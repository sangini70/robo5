import { NextResponse } from 'next/server';
import firebaseConfig from '../../../../firebase-applet-config.json';
import { getFirestoreServerAccessToken } from '../../../../src/lib/server-google-auth';
import { buildSearchIndex, buildSearchToken } from '../../../../src/lib/admin-search';
import {
  applyPostWithSlugLockTransaction,
  deletePostWithSlugLockTransaction,
} from '../../../../src/lib/firestore-restore-transaction';
import {
  getNextPendingPublicationDate,
  shouldDispatchImmediatePublication,
  type PublicationState,
} from '../../../../src/lib/admin-publication-broker';
import {
  createPersistedPublicationRecord,
  claimPublicationRecord,
  createPublicationRecordIfAbsent,
  getPublicationRecord,
  isActivePublicationState,
  updatePublicationRecord,
  type PersistedPublicationRecord,
} from '../../../../src/lib/admin-publication-store';

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { referenceValue: string }
  | { bytesValue: string }
  | { geoPointValue: { latitude: number; longitude: number } }
  | { mapValue: { fields: Record<string, FirestoreValue> } }
  | { arrayValue: { values: FirestoreValue[] } };

type FirestoreDocument = {
  name?: string;
  fields?: Record<string, FirestoreValue>;
};

type FirestoreRunQueryResponse = {
  document?: FirestoreDocument;
  done?: boolean;
  readTime?: string;
  skippedResults?: number;
  transaction?: string;
};

type FirestoreAdminConfig = {
  projectId: string;
  databaseId: string;
  clientEmail: string;
  privateKey: string;
};

type PublishWorkflowConfig = {
  owner: string;
  repo: string;
  workflowFile: string;
  branch: string;
  token: string | undefined;
};

const FIRESTORE_BASE_URL = 'https://firestore.googleapis.com/v1';
const IDENTITY_TOOLKIT_BASE_URL = 'https://identitytoolkit.googleapis.com/v1';
const FIRESTORE_EMULATOR_BASE_URL = 'http://127.0.0.1:38180/v1';
const IDENTITY_TOOLKIT_EMULATOR_BASE_URL = 'http://127.0.0.1:39299/identitytoolkit.googleapis.com/v1';

function isAdminApiEmulatorMode() {
  return process.env.ROBO5_EMULATOR_MODE === 'true'
    && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'robo5-admin-emulator'
    && process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID === 'robo5-admin-emulator';
}

function getFirestoreBaseUrl() {
  return isAdminApiEmulatorMode() ? FIRESTORE_EMULATOR_BASE_URL : FIRESTORE_BASE_URL;
}

function getIdentityToolkitBaseUrl() {
  return isAdminApiEmulatorMode() ? IDENTITY_TOOLKIT_EMULATOR_BASE_URL : IDENTITY_TOOLKIT_BASE_URL;
}

function getFirestoreAdminConfig(): FirestoreAdminConfig {
  const projectId = isAdminApiEmulatorMode()
    ? 'robo5-admin-emulator'
    : firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID;
  const databaseId = isAdminApiEmulatorMode()
    ? 'robo5-admin-emulator'
    : firebaseConfig.firestoreDatabaseId || '(default)';
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;

  if (!projectId) {
    throw new Error('FIREBASE_PROJECT_ID is required for Firestore admin access.');
  }
  if (!clientEmail && !isAdminApiEmulatorMode() && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('FIREBASE_CLIENT_EMAIL is required for Firestore admin access.');
  }
  if (!privateKey && !isAdminApiEmulatorMode() && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('FIREBASE_PRIVATE_KEY is required for Firestore admin access.');
  }

  return {
    projectId,
    databaseId,
    clientEmail: clientEmail || 'emulator-client@example.test',
    privateKey: privateKey ? privateKey.replace(/\\n/g, '\n') : '',
  };
}

function getPublishWorkflowConfig(): PublishWorkflowConfig {
  return {
    owner: process.env.GITHUB_OWNER || 'sangini70',
    repo: process.env.GITHUB_REPO || 'robo5',
    workflowFile: process.env.GITHUB_WORKFLOW_FILE || 'publish-json.yml',
    branch: process.env.GITHUB_BRANCH || 'main',
    token: process.env.GITHUB_TOKEN,
  };
}

function normalizeTimestampInput(value: any): string | null {
  if (value === null || value === undefined || value === '') return null;

  if (typeof value === 'string') {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed.toISOString();
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }

  if (typeof value?.toDate === 'function') {
    const parsed = value.toDate();
    return parsed instanceof Date && !Number.isNaN(parsed.getTime()) ? parsed.toISOString() : null;
  }

  return null;
}

function toFirestoreValue(value: any, fieldPath = ''): FirestoreValue | undefined {
  if (value === undefined) return undefined;

  const fieldName = fieldPath.split('.').pop() || fieldPath;
  const shouldConvertToTimestamp = ['createdAt', 'updatedAt', 'publishDate', 'changedAt'].includes(fieldName);

  if (shouldConvertToTimestamp) {
    const timestampValue = normalizeTimestampInput(value);
    if (timestampValue) {
      return { timestampValue };
    }
    if (value === null) {
      return { nullValue: null };
    }
    return undefined;
  }

  if (value === null) return { nullValue: null };

  if (Array.isArray(value)) {
    return {
      arrayValue: {
        values: value
          .map((item, index) => toFirestoreValue(item, `${fieldPath}.${index}`))
          .filter((item): item is FirestoreValue => Boolean(item)),
      },
    };
  }

  if (value instanceof Date) {
    return { timestampValue: value.toISOString() };
  }

  switch (typeof value) {
    case 'string':
      return { stringValue: value };
    case 'number':
      return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    case 'boolean':
      return { booleanValue: value };
    case 'object': {
      const fields: Record<string, FirestoreValue> = {};
      for (const [key, nestedValue] of Object.entries(value)) {
        const encoded = toFirestoreValue(nestedValue, fieldPath ? `${fieldPath}.${key}` : key);
        if (encoded !== undefined) {
          fields[key] = encoded;
        }
      }
      return { mapValue: { fields } };
    }
    default:
      return { stringValue: String(value) };
  }
}

function encodeFirestoreFields(data: Record<string, any>) {
  const fields: Record<string, FirestoreValue> = {};
  for (const [key, value] of Object.entries(data)) {
    const encoded = toFirestoreValue(value, key);
    if (encoded !== undefined) {
      fields[key] = encoded;
    }
  }
  return fields;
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

function normalizePostDocument(post: Record<string, any>) {
  const normalized = { ...post };
  if (!normalized.id && normalized.slug) {
    normalized.id = normalized.slug;
  }
  return normalized;
}

function getCollectionPath() {
  const { projectId, databaseId } = getFirestoreAdminConfig();
  return `${getFirestoreBaseUrl()}/projects/${projectId}/databases/${databaseId}/documents/posts`;
}

type PublishDispatchResult = {
  ok: boolean;
  reason: 'dispatched' | 'mock_dispatched' | 'not_required' | 'missing_github_token' | 'github_http_error' | 'dispatch_exception';
};

type PendingPublicationMarkerResult = {
  ok: boolean;
  reason: 'updated' | 'cleared' | 'unchanged' | 'missing_github_token' | 'github_http_error' | 'marker_exception';
};

const PENDING_PUBLICATION_MARKER_PATH = '.github/pending-publication.json';

async function dispatchPublishWorkflow(trigger: 'save' | 'delete', docId: string): Promise<PublishDispatchResult> {
  const { owner, repo, workflowFile, branch, token } = getPublishWorkflowConfig();

  if (process.env.ROBO5_PUBLICATION_MODE === 'mock') {
    if (process.env.NODE_ENV === 'production' || process.env.ROBO5_EMULATOR_MODE !== 'true') {
      throw new Error('Mock publication mode is only available in a non-production emulator session.');
    }
    console.info('MOCK PUBLISH WORKFLOW DISPATCH', { trigger, docId });
    return { ok: true, reason: 'mock_dispatched' };
  }

  if (!token) {
    console.warn('PUBLISH WORKFLOW DISPATCH WARNING', {
      trigger,
      docId,
      reason: 'Missing GITHUB_TOKEN',
      owner,
      repo,
      workflowFile,
      branch,
    });
    return { ok: false, reason: 'missing_github_token' };
  }

  try {
    const response = await fetch(
      `https://api.github.com/repos/${owner}/${repo}/actions/workflows/${encodeURIComponent(workflowFile)}/dispatches`,
      {
        method: 'POST',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          'X-GitHub-Api-Version': '2022-11-28',
        },
        body: JSON.stringify({
          ref: branch,
        }),
      }
    );

    if (!response.ok) {
      const errorText = await response.text();
      console.warn('PUBLISH WORKFLOW DISPATCH WARNING', {
        trigger,
        docId,
        owner,
        repo,
        workflowFile,
        branch,
        status: response.status,
        error: errorText || response.statusText,
      });
      return { ok: false, reason: 'github_http_error' };
    }

    return { ok: true, reason: 'dispatched' };
  } catch (error) {
    console.warn('PUBLISH WORKFLOW DISPATCH WARNING', {
      trigger,
      docId,
      owner,
      repo,
      workflowFile,
      branch,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, reason: 'dispatch_exception' };
  }
}

async function updatePendingPublicationMarker(nextPublishDate: string | null): Promise<PendingPublicationMarkerResult> {
  const { owner, repo, branch, token } = getPublishWorkflowConfig();

  if (process.env.ROBO5_PUBLICATION_MODE === 'mock') {
    if (process.env.NODE_ENV === 'production' || process.env.ROBO5_EMULATOR_MODE !== 'true') {
      throw new Error('Mock publication mode is only available in a non-production emulator session.');
    }
    console.info('MOCK PENDING PUBLICATION MARKER', { nextPublishDate });
    return { ok: true, reason: nextPublishDate ? 'updated' : 'cleared' };
  }

  if (!token) {
    console.warn('PENDING PUBLICATION MARKER WARNING', {
      reason: 'Missing GITHUB_TOKEN',
      owner,
      repo,
      branch,
    });
    return { ok: false, reason: 'missing_github_token' };
  }

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
  const contentsUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${PENDING_PUBLICATION_MARKER_PATH}`;

  try {
    const currentResponse = await fetch(`${contentsUrl}?ref=${encodeURIComponent(branch)}`, { headers });
    let sha: string | undefined;
    let currentNextPublishDate: string | null = null;

    if (currentResponse.ok) {
      const currentPayload = await currentResponse.json();
      sha = typeof currentPayload?.sha === 'string' ? currentPayload.sha : undefined;
      if (typeof currentPayload?.content === 'string') {
        try {
          const currentMarker = JSON.parse(Buffer.from(currentPayload.content, 'base64').toString('utf8'));
          currentNextPublishDate = normalizeTimestampInput(currentMarker?.nextPublishDate);
        } catch {
          currentNextPublishDate = null;
        }
      }
    } else if (currentResponse.status !== 404) {
      const errorText = await currentResponse.text();
      console.warn('PENDING PUBLICATION MARKER WARNING', {
        reason: 'GitHub marker read failed',
        owner,
        repo,
        branch,
        status: currentResponse.status,
        error: errorText || currentResponse.statusText,
      });
      return { ok: false, reason: 'github_http_error' };
    }

    const candidateDate = normalizeTimestampInput(nextPublishDate);
    const currentDate = currentNextPublishDate ? new Date(currentNextPublishDate) : null;
    const candidate = candidateDate ? new Date(candidateDate) : null;
    if (!candidate && !sha) {
      return { ok: true, reason: 'unchanged' };
    }

    if (!candidate && sha) {
      const deleteResponse = await fetch(contentsUrl, {
        method: 'DELETE',
        headers: {
          ...headers,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          message: 'chore(sync): clear pending publication marker',
          sha,
          branch,
        }),
      });
      if (!deleteResponse.ok) {
        const errorText = await deleteResponse.text();
        console.warn('PENDING PUBLICATION MARKER WARNING', {
          reason: 'GitHub marker delete failed',
          owner,
          repo,
          branch,
          status: deleteResponse.status,
          error: errorText || deleteResponse.statusText,
        });
        return { ok: false, reason: 'github_http_error' };
      }
      return { ok: true, reason: 'cleared' };
    }

    if (currentDate && !Number.isNaN(currentDate.getTime()) && currentDate.getTime() === candidate!.getTime()) {
      return { ok: true, reason: 'unchanged' };
    }

    const marker = JSON.stringify({ nextPublishDate: candidate.toISOString() }, null, 2) + '\n';
    const updateResponse = await fetch(contentsUrl, {
      method: 'PUT',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        message: 'chore(sync): update pending publication marker',
        content: Buffer.from(marker, 'utf8').toString('base64'),
        branch,
        ...(sha ? { sha } : {}),
      }),
    });

    if (!updateResponse.ok) {
      const errorText = await updateResponse.text();
      console.warn('PENDING PUBLICATION MARKER WARNING', {
        reason: 'GitHub marker write failed',
        owner,
        repo,
        branch,
        status: updateResponse.status,
        error: errorText || updateResponse.statusText,
      });
      return { ok: false, reason: 'github_http_error' };
    }

    return { ok: true, reason: 'updated' };
  } catch (error) {
    console.warn('PENDING PUBLICATION MARKER WARNING', {
      reason: 'GitHub marker exception',
      owner,
      repo,
      branch,
      error: error instanceof Error ? error.message : String(error),
    });
    return { ok: false, reason: 'marker_exception' };
  }
}

function getDocumentPath(id: string) {
  return `${getCollectionPath()}/${encodeURIComponent(id)}`;
}

async function findFirestorePostsBySlug(slug: string) {
  const normalizedSlug = slug.trim();
  if (!normalizedSlug) {
    return [];
  }

  const { projectId, databaseId } = getFirestoreAdminConfig();
  const response = await firestoreRequest(`projects/${projectId}/databases/${databaseId}/documents:runQuery`, {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [
          {
            collectionId: 'posts',
          },
        ],
        where: {
          fieldFilter: {
            field: {
              fieldPath: 'slug',
            },
            op: 'EQUAL',
            value: {
              stringValue: normalizedSlug,
            },
          },
        },
        limit: 1,
      },
    }),
  });

  const payload = parseRunQueryResponses(await response.text());
  return payload
    .filter((entry) => entry?.document?.name)
    .map((entry) => normalizePostDocument(fromFirestoreDocument(entry.document)));
}

async function findFirestorePostsBySearchToken(searchToken: string) {
  const normalizedSearch = buildSearchToken(searchToken);
  const queryTokens = Array.from(
    new Set(
      searchToken
        .split(/[\s-]+/)
        .map((value) => buildSearchToken(value))
        .filter(Boolean),
    ),
  ).slice(0, 30);

  if (!normalizedSearch || queryTokens.length === 0) {
    return [];
  }

  const { projectId, databaseId } = getFirestoreAdminConfig();
  const response = await firestoreRequest(`projects/${projectId}/databases/${databaseId}/documents:runQuery`, {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [
          {
            collectionId: 'posts',
          },
        ],
        where: {
          fieldFilter: {
            field: {
              fieldPath: 'searchIndex.tokens',
            },
            op: 'ARRAY_CONTAINS_ANY',
            value: {
              arrayValue: {
                values: queryTokens.map((token) => ({
                  stringValue: token,
                })),
              },
            },
          },
        },
      },
    }),
  });

  const payload = parseRunQueryResponses(await response.text());
  const candidatePosts = payload
    .filter((entry) => entry?.document?.name)
    .map((entry) => normalizePostDocument(fromFirestoreDocument(entry.document)));

  return candidatePosts.filter((post) => {
    const normalizedTitle = buildSearchToken(post.title);
    const normalizedSlug = buildSearchToken(post.slug);
    return normalizedTitle.includes(normalizedSearch) || normalizedSlug.includes(normalizedSearch);
  });
}

function createSlugConflictError() {
  const error = new Error('이미 사용 중인 슬러그입니다.');
  (error as any).status = 409;
  return error;
}

async function assertUniqueSlug(slug: string, currentDocId: string) {
  const matchingPosts = await findFirestorePostsBySlug(slug);
  const conflictingPosts = matchingPosts.filter((post) => String(post.id || '').trim() !== currentDocId.trim());

  if (conflictingPosts.length > 0) {
    throw createSlugConflictError();
  }
}

async function getAccessToken() {
  if (isAdminApiEmulatorMode()) {
    return 'owner';
  }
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

function createAuthError(status: 401 | 403, message: string) {
  return Object.assign(new Error(message), { status });
}

function getBearerToken(request: Request) {
  const authorization = request.headers.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) {
    throw createAuthError(401, 'Authentication is required.');
  }

  return match[1].trim();
}

async function verifyFirebaseIdToken(idToken: string) {
  const response = await fetch(
    `${getIdentityToolkitBaseUrl()}/accounts:lookup?key=${encodeURIComponent(isAdminApiEmulatorMode() ? 'demo-api-key' : firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );

  if (!response.ok) {
    throw createAuthError(401, 'Invalid or expired authentication token.');
  }

  const payload = await response.json();
  const user = Array.isArray(payload?.users) ? payload.users[0] : null;
  if (!user?.localId) {
    throw createAuthError(401, 'Invalid authentication token.');
  }

  return {
    uid: String(user.localId),
    email: typeof user.email === 'string' ? user.email.toLowerCase() : '',
    emailVerified: user.emailVerified === true,
  };
}

async function isFirebaseAdmin(user: { uid: string; email: string; emailVerified: boolean }) {
  const { projectId, databaseId } = getFirestoreAdminConfig();
  try {
    const response = await firestoreRequest(
      `projects/${projectId}/databases/${databaseId}/documents/users/${encodeURIComponent(user.uid)}`,
      { method: 'GET' }
    );
    const userDocument = fromFirestoreDocument(await response.json());
    return userDocument.role === 'admin';
  } catch (error: any) {
    if (String(error?.message || '').includes('(404)')) {
      return false;
    }
    throw error;
  }
}

async function requireAdminRequest(request: Request) {
  const user = await verifyFirebaseIdToken(getBearerToken(request));
  if (!(await isFirebaseAdmin(user))) {
    throw createAuthError(403, 'Administrator permission is required.');
  }
}

type ListFirestorePostsOptions = {
  pageSize?: number;
  pageToken?: string | null;
};

type FirestorePostsPage = {
  posts: Record<string, any>[];
  nextCursor: string | null;
  hasMore: boolean;
};

type AdminPostsCursor = {
  updatedAt: string;
  name: string;
};

function encodeAdminPostsCursor(cursor: AdminPostsCursor | null): string | null {
  if (!cursor) {
    return null;
  }

  return JSON.stringify(cursor);
}

function decodeAdminPostsCursor(value: string | null): AdminPostsCursor | null {
  if (!value) {
    return null;
  }

  try {
    const parsed = JSON.parse(value);
    const updatedAt = typeof parsed?.updatedAt === 'string' ? parsed.updatedAt.trim() : '';
    const name = typeof parsed?.name === 'string' ? parsed.name.trim() : '';

    if (!updatedAt || !name) {
      return null;
    }

    const parsedDate = new Date(updatedAt);
    if (Number.isNaN(parsedDate.getTime())) {
      return null;
    }

    return {
      updatedAt: parsedDate.toISOString(),
      name,
    };
  } catch {
    return null;
  }
}

function extractAdminPostsCursor(document: FirestoreDocument): AdminPostsCursor | null {
  const updatedAtValue = document.fields?.updatedAt && 'timestampValue' in document.fields.updatedAt
    ? document.fields.updatedAt.timestampValue
    : null;

  if (!updatedAtValue || !document.name) {
    return null;
  }

  const parsedDate = new Date(updatedAtValue);
  if (Number.isNaN(parsedDate.getTime())) {
    return null;
  }

  return {
    updatedAt: parsedDate.toISOString(),
    name: document.name,
  };
}

function parseRunQueryResponses(bodyText: string): FirestoreRunQueryResponse[] {
  const trimmed = bodyText.trim();
  if (!trimmed) {
    return [];
  }

  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) {
      return parsed as FirestoreRunQueryResponse[];
    }

    return [parsed as FirestoreRunQueryResponse];
  } catch {
    return trimmed
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => JSON.parse(line) as FirestoreRunQueryResponse);
  }
}

async function listFirestorePosts(options: ListFirestorePostsOptions = {}): Promise<Record<string, any>[] | FirestorePostsPage> {
  const hasPagedRequest = typeof options.pageSize === 'number' && options.pageSize > 0;

  if (hasPagedRequest) {
    const { projectId, databaseId } = getFirestoreAdminConfig();
    const cursor = decodeAdminPostsCursor(options.pageToken || null);
    const requestBody: Record<string, any> = {
      structuredQuery: {
        from: [
          {
            collectionId: 'posts',
          },
        ],
        orderBy: [
          {
            field: {
              fieldPath: 'updatedAt',
            },
            direction: 'DESCENDING',
          },
          {
            field: {
              fieldPath: '__name__',
            },
            direction: 'DESCENDING',
          },
        ],
        limit: options.pageSize,
      },
    };

    if (cursor) {
      requestBody.structuredQuery.startAt = {
        before: false,
        values: [
          {
            timestampValue: cursor.updatedAt,
          },
          {
            referenceValue: cursor.name,
          },
        ],
      };
    }

    const response = await firestoreRequest(`projects/${projectId}/databases/${databaseId}/documents:runQuery`, {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });

    const payload = parseRunQueryResponses(await response.text());
    const documents = payload
      .map((entry) => entry.document)
      .filter((document): document is FirestoreDocument => Boolean(document));
    const posts = documents.map((document) => normalizePostDocument(fromFirestoreDocument(document)));
    const nextCursor = documents.length > 0 ? encodeAdminPostsCursor(extractAdminPostsCursor(documents[documents.length - 1])) : null;

    return {
      posts,
      nextCursor,
      hasMore: posts.length === options.pageSize,
    };
  }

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
      const decoded = fromFirestoreDocument(document);
      const normalized = normalizePostDocument(decoded);
      posts.push(normalized);
    }
    pageToken = payload.nextPageToken;
  } while (pageToken);

  return posts.sort((a, b) => {
    const dateA = new Date(a.updatedAt || a.createdAt || 0).getTime();
    const dateB = new Date(b.updatedAt || b.createdAt || 0).getTime();
    return dateB - dateA;
  });
}

async function getFirestorePost(id: string) {
  const { projectId, databaseId } = getFirestoreAdminConfig();
  try {
    const response = await firestoreRequest(`projects/${projectId}/databases/${databaseId}/documents/posts/${encodeURIComponent(id)}`, {
      method: 'GET',
    });
    const payload = await response.json();
    return normalizePostDocument(fromFirestoreDocument(payload));
  } catch (error: any) {
    if (String(error?.message || '').includes('(404)')) {
      return null;
    }
    throw error;
  }
}

function buildFirestorePayload(postData: Record<string, any>, mode: 'create' | 'edit', existingPost: Record<string, any> | null) {
  const nowIso = new Date().toISOString();
  const docId = postData.id || Date.now().toString();
  const createdAtValue = normalizeTimestampInput(postData.createdAt)
    || normalizeTimestampInput(existingPost?.createdAt)
    || nowIso;
  const updatedAtValue = nowIso;
  const existingPublishDateValue = normalizeTimestampInput(existingPost?.publishDate);
  const incomingPublishDateValue = normalizeTimestampInput(postData.publishDate);
  const existingPublishDate = existingPublishDateValue ? new Date(existingPublishDateValue) : null;
  const isImmutablePublishedDate =
    mode === 'edit'
    && String(existingPost?.status ?? '').trim() === 'published'
    && existingPublishDate
    && !Number.isNaN(existingPublishDate.getTime())
    && existingPublishDate <= new Date();
  const publishDateValue = isImmutablePublishedDate
    ? existingPublishDateValue
    : incomingPublishDateValue;

  const documentData: Record<string, any> = {
    ...(mode === 'edit' && existingPost ? existingPost : {}),
    ...postData,
    id: docId,
    createdAt: createdAtValue,
    updatedAt: updatedAtValue,
    publishDate: publishDateValue ?? null,
  };

  documentData.searchIndex = buildSearchIndex(documentData.title, documentData.slug);

  if (typeof documentData.authorId === 'undefined') {
    delete documentData.authorId;
  }

  return {
    docId,
    documentData,
  };
}

function shouldDispatchPublishWorkflow(
  mode: 'create' | 'edit',
  documentData: Record<string, any>,
  existingPost: Record<string, any> | null
) {
  const nextStatus = String(documentData.status ?? existingPost?.status ?? '').trim();
  if (nextStatus !== 'published') {
    return false;
  }

  const publishDateValue = normalizeTimestampInput(documentData.publishDate ?? existingPost?.publishDate);
  if (publishDateValue) {
    const publishDate = new Date(publishDateValue);
    if (!Number.isNaN(publishDate.getTime()) && publishDate > new Date()) {
      return false;
    }
  }

  return mode === 'create' || mode === 'edit';
}

function getPendingPublishDate(documentData: Record<string, any>) {
  if (String(documentData.status ?? '').trim() !== 'published') {
    return null;
  }

  const publishDateValue = normalizeTimestampInput(documentData.publishDate);
  if (!publishDateValue) return null;

  const publishDate = new Date(publishDateValue);
  return !Number.isNaN(publishDate.getTime()) && publishDate > new Date()
    ? publishDate.toISOString()
    : null;
}

function getPublicationStoreConfig(token: string) {
  const { projectId, databaseId } = getFirestoreAdminConfig();
  return {
    projectId,
    databaseId,
    token,
    baseUrl: getFirestoreBaseUrl(),
  };
}

function publicationRecordForPost(
  documentData: Record<string, any>,
  state: 'scheduled' | 'requested',
  attempt = 1,
): PersistedPublicationRecord {
  const postId = String(documentData.id || '');
  const postVersion = normalizeTimestampInput(documentData.updatedAt) || 'unknown';
  const requestKey = `${postId}:${postVersion}`;
  return createPersistedPublicationRecord({
    postId,
    requestKey,
    postVersion,
    publishDate: normalizeTimestampInput(documentData.publishDate),
    state,
    attempt,
    attemptId: `${requestKey}:${attempt}`,
    buildStatus: 'pending',
    deploymentStatus: 'pending',
  });
}

function publicationRecordResponse(record: PersistedPublicationRecord | null) {
  if (!record) return null;
  return {
    requestKey: record.requestKey,
    postId: record.postId,
    postVersion: record.postVersion,
    state: record.state,
    attempt: record.attempt,
    requestedAt: record.requestedAt,
    publishDate: record.publishDate,
    ...(record.failedStage ? { failedStage: record.failedStage } : {}),
    ...(record.error ? { error: record.error } : {}),
    ...(record.lastAttemptAt ? { lastAttemptAt: record.lastAttemptAt } : {}),
    ...(record.completedAt ? { completedAt: record.completedAt } : {}),
    ...(record.attemptId ? { attemptId: record.attemptId } : {}),
    ...(record.workflowRunId ? { workflowRunId: record.workflowRunId } : {}),
    ...(record.buildStatus ? { buildStatus: record.buildStatus } : {}),
    ...(record.deploymentStatus ? { deploymentStatus: record.deploymentStatus } : {}),
    ...(record.artifactVersion ? { artifactVersion: record.artifactVersion } : {}),
  };
}

async function persistPublicationFailure(
  config: ReturnType<typeof getPublicationStoreConfig>,
  record: PersistedPublicationRecord,
  failedStage: 'marker' | 'dispatch',
  error: string,
) {
  return updatePublicationRecord(config, {
    ...record,
    state: 'failed',
    failedStage,
    error,
    lastAttemptAt: new Date().toISOString(),
  });
}

async function recomputePendingPublicationMarker() {
  const posts = await listFirestorePosts();
  const nextPublishDate = getNextPendingPublicationDate(
    (Array.isArray(posts) ? posts : []).map((post) => ({
      id: String(post.id || ''),
      status: typeof post.status === 'string' ? post.status : undefined,
      publishDate: normalizeTimestampInput(post.publishDate),
      updatedAt: normalizeTimestampInput(post.updatedAt),
    }))
  );
  return updatePendingPublicationMarker(nextPublishDate);
}

function getPublicationState(
  documentData: Record<string, any>,
  dispatchResult: PublishDispatchResult,
  pendingPublishDate: string | null,
): PublicationState {
  if (pendingPublishDate) return 'scheduled';
  if (!shouldDispatchImmediatePublication({
    id: String(documentData.id || ''),
    status: documentData.status,
    publishDate: normalizeTimestampInput(documentData.publishDate),
    updatedAt: normalizeTimestampInput(documentData.updatedAt),
  })) return 'saved';
  return dispatchResult.ok ? 'requested' : 'failed';
}

async function writeFirestorePost(postData: Record<string, any>) {
  const mode: 'create' | 'edit' = postData.id ? 'edit' : 'create';
  const docId = postData.id || Date.now().toString();
  const existingPost = mode === 'edit' ? await getFirestorePost(docId) : null;
  const { documentData } = buildFirestorePayload({ ...postData, id: docId }, mode, existingPost);
  await assertUniqueSlug(String(documentData.slug || ''), String(docId));
  const { projectId, databaseId } = getFirestoreAdminConfig();
  const token = await getAccessToken();
  await applyPostWithSlugLockTransaction({
    projectId,
    databaseId,
    token,
    ...(isAdminApiEmulatorMode() ? { baseUrl: getFirestoreBaseUrl() } : {}),
    post: documentData,
    mode: mode === 'edit' ? 'update' : 'create',
    preserveFields: [
      'createdAt',
      'authorId',
      'postViews',
      'impressions',
      'clicks',
      'dailyViews',
      'dailyImpressions',
      'dailyClicks',
      'googleIndexStatus',
      'naverIndexStatus',
    ],
  });

  const pendingPublishDate = getPendingPublishDate(documentData);
  const publicationConfig = getPublicationStoreConfig(token);
  let publicationRecord: PersistedPublicationRecord | null = null;
  let publicationClaimed = false;

  if (pendingPublishDate) {
    const candidate = publicationRecordForPost(documentData, 'scheduled', 0);
    const result = await createPublicationRecordIfAbsent(publicationConfig, candidate);
    publicationRecord = result.record;
  } else if (shouldDispatchPublishWorkflow(mode, documentData, existingPost)) {
    const candidate = publicationRecordForPost(documentData, 'requested', 1);
    const result = await createPublicationRecordIfAbsent(publicationConfig, candidate);
    publicationRecord = result.record;
    publicationClaimed = result.created || !isActivePublicationState(publicationRecord.state);
  }

  const markerResult = await recomputePendingPublicationMarker();
  if (!markerResult.ok && publicationRecord) {
    publicationRecord = await persistPublicationFailure(
      publicationConfig,
      publicationRecord,
      'marker',
      markerResult.reason,
    );
  }

  const shouldDispatch = shouldDispatchPublishWorkflow(mode, documentData, existingPost);
  const dispatchResult = shouldDispatch && markerResult.ok && publicationClaimed
    ? await dispatchPublishWorkflow('save', docId)
    : { ok: true, reason: 'not_required' as const };
  if (shouldDispatch && markerResult.ok && publicationRecord && publicationClaimed) {
    publicationRecord = dispatchResult.ok
      ? await updatePublicationRecord(publicationConfig, {
        ...publicationRecord,
        state: 'requested',
        lastAttemptAt: new Date().toISOString(),
      })
      : await persistPublicationFailure(
        publicationConfig,
        publicationRecord,
        'dispatch',
        dispatchResult.reason,
      );
  }
  const publishSyncStatus = !shouldDispatch || !publicationClaimed
    ? 'not_required'
    : dispatchResult.ok
      ? 'dispatched'
      : 'failed';

  return {
    docId,
    saved: true,
    published: false,
    publishMode: 'manual' as const,
    publishSyncStatus,
    publishSyncReason: dispatchResult.reason,
    publicationState: publicationRecord?.state || getPublicationState(documentData, dispatchResult, pendingPublishDate),
    publicationRecord: publicationRecordResponse(publicationRecord),
    pendingPublicationMarkerStatus: markerResult.ok ? markerResult.reason : 'failed',
    pendingPublicationMarkerReason: markerResult.reason,
    nextStep: !markerResult.ok
      ? 'Firestore save completed, but the pending publication marker update failed; retry the scheduled post save.'
      : publishSyncStatus === 'dispatched'
      ? 'GitHub Actions workflow dispatched for JSON export.'
      : publishSyncStatus === 'not_required'
        ? 'Firestore save completed. JSON export dispatch was not required.'
        : 'Firestore save completed, but JSON export dispatch failed; check GitHub Actions.',
  };
}

async function deleteFirestorePost(id: string) {
  const { projectId, databaseId } = getFirestoreAdminConfig();
  const token = await getAccessToken();
  await deletePostWithSlugLockTransaction({
    projectId,
    databaseId,
    token,
    postId: id,
    ...(isAdminApiEmulatorMode() ? { baseUrl: getFirestoreBaseUrl() } : {}),
  });

  const markerResult = await recomputePendingPublicationMarker();
  const dispatchResult = await dispatchPublishWorkflow('delete', id);

  return {
    saved: true,
    published: false,
    publishMode: 'manual' as const,
    publishSyncStatus: dispatchResult.ok ? 'dispatched' : 'failed',
    publishSyncReason: dispatchResult.reason,
    publicationState: dispatchResult.ok ? 'requested' : 'failed',
    pendingPublicationMarkerStatus: markerResult.ok ? markerResult.reason : 'failed',
    pendingPublicationMarkerReason: markerResult.reason,
    nextStep: !markerResult.ok
      ? 'Firestore delete completed, but the pending publication marker update failed; retry the publication request.'
      : dispatchResult.ok
      ? 'GitHub Actions workflow dispatched for JSON export.'
      : 'Firestore save completed, but JSON export dispatch failed; check GitHub Actions.',
  };
}

async function retryPublication(docId: string) {
  const post = await getFirestorePost(docId);
  if (!post) {
    const error = new Error('Post not found.') as Error & { status?: number };
    error.status = 404;
    throw error;
  }

  const token = await getAccessToken();
  const publicationConfig = getPublicationStoreConfig(token);
  const pendingPublishDate = getPendingPublishDate(post);
  const postVersion = normalizeTimestampInput(post.updatedAt) || 'unknown';
  const requestKey = `${docId}:${postVersion}`;
  let publicationRecord = await getPublicationRecord(publicationConfig, requestKey);
  const markerResult = await recomputePendingPublicationMarker();
  if (pendingPublishDate) {
    if (!publicationRecord) {
      publicationRecord = (await createPublicationRecordIfAbsent(
        publicationConfig,
        publicationRecordForPost(post, 'scheduled', 0),
      )).record;
    } else if (publicationRecord.state === 'failed' && markerResult.ok) {
      publicationRecord = await updatePublicationRecord(publicationConfig, {
        ...publicationRecord,
        state: 'scheduled',
        failedStage: undefined,
        error: undefined,
        lastAttemptAt: new Date().toISOString(),
      }, (publicationRecord as any).updateTime);
    }
    if (!markerResult.ok && publicationRecord) {
      publicationRecord = await persistPublicationFailure(publicationConfig, publicationRecord, 'marker', markerResult.reason);
    }
    return {
      publicationState: publicationRecord?.state || 'scheduled' as const,
      publicationRecord: publicationRecordResponse(publicationRecord),
      publishSyncStatus: 'not_required' as const,
      pendingPublicationMarkerStatus: markerResult.ok ? markerResult.reason : 'failed',
      pendingPublicationMarkerReason: markerResult.reason,
      nextStep: '예약 발행 marker를 갱신했습니다.',
    };
  }

  if (!shouldDispatchImmediatePublication({
    id: docId,
    status: post.status,
    publishDate: normalizeTimestampInput(post.publishDate),
    updatedAt: normalizeTimestampInput(post.updatedAt),
  })) {
    return {
      publicationState: 'saved' as const,
      publishSyncStatus: 'not_required' as const,
      pendingPublicationMarkerStatus: markerResult.ok ? markerResult.reason : 'failed',
      pendingPublicationMarkerReason: markerResult.reason,
      nextStep: '현재 게시글은 즉시 발행 대상이 아닙니다.',
    };
  }

  let claimed = false;
  if (!publicationRecord) {
    const result = await createPublicationRecordIfAbsent(
      publicationConfig,
      publicationRecordForPost(post, 'requested', 1),
    );
    publicationRecord = result.record;
    claimed = result.created;
  } else if (!isActivePublicationState(publicationRecord.state)) {
    const nextRecord = {
      ...publicationRecord,
      state: 'requested' as const,
      attempt: publicationRecord.attempt + 1,
      failedStage: undefined,
      error: undefined,
      lastAttemptAt: new Date().toISOString(),
    };
    try {
      const claim = await claimPublicationRecord(publicationConfig, nextRecord, true);
      publicationRecord = claim.record;
      claimed = claim.claimed;
    } catch (error: any) {
      if (error?.status === 400 || error?.status === 409) {
        publicationRecord = await getPublicationRecord(publicationConfig, requestKey);
        claimed = false;
      } else {
        throw error;
      }
    }
  }

  if (!markerResult.ok && publicationRecord) {
    publicationRecord = await persistPublicationFailure(publicationConfig, publicationRecord, 'marker', markerResult.reason);
    return {
      publicationState: 'failed' as const,
      publicationRecord: publicationRecordResponse(publicationRecord),
      publishSyncStatus: 'failed' as const,
      publishSyncReason: markerResult.reason,
      pendingPublicationMarkerStatus: 'failed' as const,
      pendingPublicationMarkerReason: markerResult.reason,
      nextStep: 'Pending publication marker update failed; retry the publication request.',
    };
  }

  const dispatchResult = claimed
    ? await dispatchPublishWorkflow('save', docId)
    : { ok: true, reason: 'not_required' as const };
  if (publicationRecord && claimed) {
    publicationRecord = dispatchResult.ok
      ? await updatePublicationRecord(publicationConfig, {
        ...publicationRecord,
        state: 'requested',
        lastAttemptAt: new Date().toISOString(),
      })
      : await persistPublicationFailure(publicationConfig, publicationRecord, 'dispatch', dispatchResult.reason);
  }
  return {
    publicationState: publicationRecord?.state || (dispatchResult.ok ? 'requested' as const : 'failed' as const),
    publicationRecord: publicationRecordResponse(publicationRecord),
    publishSyncStatus: claimed ? (dispatchResult.ok ? 'dispatched' as const : 'failed' as const) : 'not_required' as const,
    publishSyncReason: dispatchResult.reason,
    pendingPublicationMarkerStatus: markerResult.ok ? markerResult.reason : 'failed',
    pendingPublicationMarkerReason: markerResult.reason,
    nextStep: dispatchResult.ok ? '발행 Workflow 재시도를 요청했습니다.' : '발행 재시도에 실패했습니다.',
  };
}

async function backfillSearchIndex() {
  const posts = await listFirestorePosts();
  const plannedUpdates = (Array.isArray(posts) ? posts : []).filter((post) => {
    const searchIndex = buildSearchIndex(post.title, post.slug);
    return JSON.stringify(post.searchIndex) !== JSON.stringify(searchIndex);
  }).map((post) => ({
    id: String(post.id || '').trim(),
    searchIndex: buildSearchIndex(post.title, post.slug),
  })).filter((post) => post.id);

  const missingSourceFieldCount = (Array.isArray(posts) ? posts : []).filter(
    (post) => typeof post.title !== 'string' || typeof post.slug !== 'string'
  ).length;

  for (const plannedUpdate of plannedUpdates) {
    const updateMask = new URLSearchParams();
    updateMask.append('updateMask.fieldPaths', 'searchIndex');

    await firestoreRequest(
      `projects/${getFirestoreAdminConfig().projectId}/databases/${getFirestoreAdminConfig().databaseId}/documents/posts/${encodeURIComponent(plannedUpdate.id)}?${updateMask.toString()}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          fields: encodeFirestoreFields({ searchIndex: plannedUpdate.searchIndex }),
        }),
      }
    );
  }

  return {
    reads: Array.isArray(posts) ? posts.length : 0,
    writes: plannedUpdates.length,
    skipped: (Array.isArray(posts) ? posts.length : 0) - plannedUpdates.length,
    missingSourceFieldCount,
    updated: plannedUpdates.length,
  };
}

export async function GET(request: Request) {
  try {
    await requireAdminRequest(request);
    const requestUrl = new URL(request.url);
    const id = requestUrl.searchParams.get('id')?.trim();
    if (id) {
      const post = await getFirestorePost(id);
      if (!post) return NextResponse.json(post);
      const token = await getAccessToken();
      const postVersion = normalizeTimestampInput(post.updatedAt) || 'unknown';
      const publicationRecord = await getPublicationRecord(
        getPublicationStoreConfig(token),
        `${id}:${postVersion}`,
      );
      return NextResponse.json({
        ...post,
        publicationRecord: publicationRecordResponse(publicationRecord),
      });
    }

    const exactSlug = requestUrl.searchParams.get('slug')?.trim();
    if (exactSlug) {
      const posts = await findFirestorePostsBySlug(exactSlug);
      return NextResponse.json(posts);
    }

    const searchTerm = requestUrl.searchParams.get('search')?.trim();
    if (searchTerm) {
      const matchingPosts = await findFirestorePostsBySearchToken(searchTerm);

      return NextResponse.json({
        success: true,
        posts: matchingPosts,
        nextCursor: null,
        hasMore: false,
        pageSize: matchingPosts.length,
        search: searchTerm,
      });
    }

    const hasPagedQuery = requestUrl.searchParams.has('limit') || requestUrl.searchParams.has('cursor');

    if (hasPagedQuery) {
      const requestedLimit = Number(requestUrl.searchParams.get('limit') || '10');
      const pageSize = Number.isFinite(requestedLimit) && requestedLimit > 0 ? Math.min(requestedLimit, 10) : 10;
      const cursor = requestUrl.searchParams.get('cursor');
      const page = await listFirestorePosts({
        pageSize,
        pageToken: cursor || null,
      });

      if (Array.isArray(page)) {
        return NextResponse.json({
          success: true,
          posts: page,
          nextCursor: null,
          hasMore: false,
          pageSize,
        });
      }

      return NextResponse.json({
        success: true,
        posts: page.posts,
        nextCursor: page.nextCursor,
        hasMore: page.hasMore,
        pageSize,
      });
    }

    const posts = await listFirestorePosts();
    return NextResponse.json(posts);
  } catch (error: any) {
    console.error('ADMIN POSTS GET ERROR', error);
    return NextResponse.json(
      {
        success: false,
        error: 'Failed to fetch posts',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: error?.status === 401 || error?.status === 403 ? error.status : 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    await requireAdminRequest(request);
    const postData = await request.json();
    if (postData?.action === 'backfill-search-index') {
      const result = await backfillSearchIndex();
      return NextResponse.json({
        success: true,
        ...result,
      });
    }

    if (postData?.action === 'retry-publication') {
      const id = typeof postData.id === 'string' ? postData.id.trim() : '';
      if (!id) {
        return NextResponse.json({ success: false, error: 'ID is required' }, { status: 400 });
      }
      const result = await retryPublication(id);
      return NextResponse.json({ success: true, ...result });
    }

    const publishResult = await writeFirestorePost(postData);

    return NextResponse.json({
      success: true,
      ...publishResult,
    });
  } catch (error: any) {
    console.error('Firestore POST Error:', error);
    if (error?.status === 409 || /이미 사용 중인 슬러그입니다/.test(error?.message || '')) {
      return NextResponse.json({ success: false, error: error.message }, { status: 409 });
    }
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error?.status === 401 || error?.status === 403 ? error.status : 500 }
    );
  }
}

export async function DELETE(request: Request) {
  try {
    await requireAdminRequest(request);
    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');

    if (!id) {
      return NextResponse.json({ success: false, error: 'ID is required' }, { status: 400 });
    }

    const publishResult = await deleteFirestorePost(id);
    return NextResponse.json({
      success: true,
      ...publishResult,
    });
  } catch (error: any) {
    console.error('Firestore DELETE Error:', error);
    return NextResponse.json(
      { success: false, error: error.message },
      { status: error?.status === 401 || error?.status === 403 ? error.status : 500 }
    );
  }
}
