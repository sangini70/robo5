import { NextResponse } from 'next/server';
import firebaseConfig from '../../../firebase-applet-config.json';
import { getFirestoreServerAccessToken } from '../../../src/lib/server-google-auth';

type FirestoreAdminConfig = {
  projectId: string;
  databaseId: string;
  clientEmail: string;
  privateKey: string;
};

const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const FIRESTORE_BASE_URL = 'https://firestore.googleapis.com/v1';


function getFirestoreAdminConfig(): FirestoreAdminConfig {
  const projectId = firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID;
  const databaseId = firebaseConfig.firestoreDatabaseId || '(default)';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is required for Firestore admin access.');
  }
  if (!clientEmail && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('FIREBASE_CLIENT_EMAIL is required for Firestore admin access.');
  }
  if (!privateKey && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('FIREBASE_PRIVATE_KEY is required for Firestore admin access.');
  }

  return {
    projectId,
    databaseId,
    clientEmail,
    privateKey: privateKey.replace(/\\n/g, '\n'),
  };
}

function normalizeFirestoreValue(value: any): any {
  if (value == null) return value;
  if (typeof value?.toDate === 'function') {
    return value.toDate().toISOString();
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (Array.isArray(value)) {
    return value.map(normalizeFirestoreValue);
  }
  if (typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [key, normalizeFirestoreValue(nestedValue)])
    );
  }
  return value;
}

async function getAccessToken() {
  return getFirestoreServerAccessToken();
}

async function firestoreRequest(path: string, init: RequestInit = {}) {
  const token = await getAccessToken();
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${token}`);
  if (!headers.has('Content-Type') && init.body) {
    headers.set('Content-Type', 'application/json');
  }

  const response = await fetch(`${FIRESTORE_BASE_URL}/${path}`, {
    ...init,
    headers,
  });

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(`Firestore request failed (${response.status}): ${errorText || response.statusText}`);
  }

  return response;
}

async function updateFirestorePostViews(postId: string) {
  const { projectId, databaseId } = getFirestoreAdminConfig();
  const document = `projects/${projectId}/databases/${databaseId}/documents/posts/${encodeURIComponent(postId)}`;
  const response = await firestoreRequest(
    `projects/${projectId}/databases/${databaseId}/documents:commit`,
    {
      method: 'POST',
      body: JSON.stringify({
        writes: [
          {
            currentDocument: { exists: true },
            transform: {
              document,
              fieldTransforms: [
                {
                  fieldPath: 'postViews',
                  increment: { integerValue: '1' },
                },
              ],
            },
          },
        ],
      }),
    }
  );

  const payload = await response.json();
  const views = payload?.writeResults?.[0]?.transformResults?.[0]?.integerValue;
  return typeof views === 'string' ? Number(views) : null;
}

export async function POST(request: Request) {
  try {
    const { postId } = await request.json();
    if (typeof postId !== 'string' || !postId.trim()) {
      return NextResponse.json({ error: 'Post ID is required' }, { status: 400 });
    }

    const views = await updateFirestorePostViews(postId.trim());
    return NextResponse.json({ success: true, views });
  } catch (error: any) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
}
