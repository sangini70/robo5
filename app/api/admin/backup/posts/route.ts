import { NextResponse } from 'next/server';
import firebaseConfig from '../../../../../firebase-applet-config.json';
import { getFirestoreServerAccessToken } from '../../../../../src/lib/server-google-auth';
import { getAuthErrorStatus, requireAdminRequest } from '../../../../../src/lib/admin-server-auth';

type FirestoreDocument = {
  name?: string;
  fields?: Record<string, any>;
};

type FirestoreAdminConfig = {
  projectId: string;
  databaseId: string;
  clientEmail: string;
  privateKey: string;
};

const FIRESTORE_BASE_URL = 'https://firestore.googleapis.com/v1';
const FIRESTORE_EMULATOR_BASE_URL = 'http://127.0.0.1:38180/v1';


function isAdminApiEmulatorMode() {
  return process.env.ROBO5_EMULATOR_MODE === 'true'
    && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'robo5-admin-emulator'
    && process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID === 'robo5-admin-emulator';
}

function getFirestoreBaseUrl() {
  return isAdminApiEmulatorMode() ? FIRESTORE_EMULATOR_BASE_URL : FIRESTORE_BASE_URL;
}

function getFirestoreAdminConfig(): FirestoreAdminConfig {
  const projectId = isAdminApiEmulatorMode() ? 'robo5-admin-emulator' : firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID;
  const databaseId = isAdminApiEmulatorMode() ? 'robo5-admin-emulator' : firebaseConfig.firestoreDatabaseId || '(default)';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is required for Firestore backup access.');
  }
  if (!clientEmail && !isAdminApiEmulatorMode() && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('FIREBASE_CLIENT_EMAIL is required for Firestore backup access.');
  }
  if (!privateKey && !isAdminApiEmulatorMode() && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('FIREBASE_PRIVATE_KEY is required for Firestore backup access.');
  }

  return {
    projectId,
    databaseId,
    clientEmail: clientEmail || 'emulator-client@example.test',
    privateKey: privateKey ? privateKey.replace(/\\n/g, '\n') : '',
  };
}

function fromFirestoreValue(value: any): any {
  if (value === null || value === undefined) return null;

  if (typeof value !== 'object') {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => fromFirestoreValue(item));
  }

  if ('nullValue' in value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return Number(value.doubleValue);
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('referenceValue' in value) return value.referenceValue;
  if ('bytesValue' in value) return value.bytesValue;
  if ('geoPointValue' in value) {
    return {
      latitude: Number(value.geoPointValue.latitude),
      longitude: Number(value.geoPointValue.longitude),
    };
  }

  if ('arrayValue' in value) {
    return (value.arrayValue.values || []).map((item: any) => fromFirestoreValue(item));
  }

  if ('mapValue' in value) {
    const result: Record<string, any> = {};
    const fields = value.mapValue.fields || {};
    for (const [key, nestedValue] of Object.entries(fields)) {
      result[key] = fromFirestoreValue(nestedValue);
    }
    return result;
  }

  const result: Record<string, any> = {};
  for (const [key, nestedValue] of Object.entries(value)) {
    result[key] = fromFirestoreValue(nestedValue);
  }
  return result;
}

function fromFirestoreDocument(document: FirestoreDocument) {
  const data: Record<string, any> = {};
  const fields = document?.fields || {};

  for (const [key, value] of Object.entries(fields)) {
    data[key] = fromFirestoreValue(value);
  }

  if (!data.id && document.name) {
    data.id = document.name.split('/').pop() || data.id;
  }

  return data;
}

async function getAccessToken() {
  if (isAdminApiEmulatorMode()) return 'owner';
  return getFirestoreServerAccessToken();
}

async function firestoreRequest(path: string, init: RequestInit = {}) {
  const token = await getAccessToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${getFirestoreBaseUrl()}/${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Firestore request failed (${response.status}): ${errorText || response.statusText}`);
  }

  return response;
}

async function listFirestorePosts() {
  const posts: Record<string, any>[] = [];
  let pageToken: string | undefined;
  const { projectId, databaseId } = getFirestoreAdminConfig();

  do {
    const params = new URLSearchParams({
      pageSize: '1000',
    });
    if (pageToken) {
      params.set('pageToken', pageToken);
    }

    const response = await firestoreRequest(`projects/${projectId}/databases/${databaseId}/documents/posts?${params.toString()}`, {
      method: 'GET',
    });

    const payload = await response.json();
    const documents: FirestoreDocument[] = Array.isArray(payload.documents) ? payload.documents : [];
    for (const document of documents) {
      posts.push(fromFirestoreDocument(document));
    }
    pageToken = payload.nextPageToken;
  } while (pageToken);

  return posts.sort((a, b) => {
    const dateA = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const dateB = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return dateB - dateA;
  });
}

function buildBackupFilename(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  const hours = String(date.getHours()).padStart(2, '0');
  const minutes = String(date.getMinutes()).padStart(2, '0');
  const seconds = String(date.getSeconds()).padStart(2, '0');
  return `firestore-posts-backup-${year}${month}${day}-${hours}${minutes}${seconds}.json`;
}

export async function GET(request: Request) {
  try {
    await requireAdminRequest(request);
    const posts = await listFirestorePosts();
    const exportedAt = new Date().toISOString();
    const body = {
      source: 'firestore.posts',
      count: posts.length,
      exportedAt,
      posts,
    };
    const filename = buildBackupFilename();

    return NextResponse.json(body, {
      headers: {
        'Content-Type': 'application/json',
        'Content-Disposition': `attachment; filename=${filename}`,
      },
    });
  } catch (error: any) {
    return NextResponse.json(
      {
        source: 'firestore.posts',
        count: 0,
        exportedAt: new Date().toISOString(),
        posts: [],
        success: false,
        error: error instanceof Error ? error.message : String(error),
      },
      { status: getAuthErrorStatus(error) }
    );
  }
}
