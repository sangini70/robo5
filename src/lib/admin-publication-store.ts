import type { PublicationRecord, PublicationState, PublicationStage } from './admin-publication-broker';

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { timestampValue: string }
  | { nullValue: null };

export type PersistedPublicationRecord = PublicationRecord & {
  postId: string;
  postVersion: string;
  requestedAt: string;
  publishDate: string | null;
  lastAttemptAt?: string;
  completedAt?: string;
  attemptId?: string;
  workflowRunId?: string;
  buildStatus?: 'pending' | 'success' | 'failed';
  deploymentStatus?: 'pending' | 'success' | 'failed';
  artifactVersion?: string;
  callbackId?: string;
};

type LoadedPublicationRecord = PersistedPublicationRecord & { updateTime?: string };

export type PublicationStoreConfig = {
  projectId: string;
  databaseId: string;
  token: string;
  baseUrl: string;
};

function encode(value: string) {
  // Firestore Emulator treats an encoded colon as a literal "%3A" in the
  // document ID. Keep the request-key separator readable in the REST path.
  return encodeURIComponent(value).replace(/%3A/gi, ':');
}
function toFirestoreFields(record: PersistedPublicationRecord) {
  const fields: Record<string, FirestoreValue> = {
    postId: { stringValue: record.postId },
    requestKey: { stringValue: record.requestKey },
    postVersion: { stringValue: record.postVersion },
    requestedAt: { timestampValue: record.requestedAt },
    publishDate: record.publishDate
      ? { timestampValue: record.publishDate }
      : { nullValue: null },
    state: { stringValue: record.state },
    attempt: { integerValue: String(record.attempt) },
  };

  if (record.failedStage) fields.failedStage = { stringValue: record.failedStage };
  if (record.error) fields.error = { stringValue: record.error.slice(0, 2000) };
  if (record.lastAttemptAt) fields.lastAttemptAt = { timestampValue: record.lastAttemptAt };
  if (record.completedAt) fields.completedAt = { timestampValue: record.completedAt };
  if (record.attemptId) fields.attemptId = { stringValue: record.attemptId };
  if (record.workflowRunId) fields.workflowRunId = { stringValue: record.workflowRunId };
  if (record.buildStatus) fields.buildStatus = { stringValue: record.buildStatus };
  if (record.deploymentStatus) fields.deploymentStatus = { stringValue: record.deploymentStatus };
  if (record.artifactVersion) fields.artifactVersion = { stringValue: record.artifactVersion };
  if (record.callbackId) fields.callbackId = { stringValue: record.callbackId };
  return fields;
}

function fromFirestoreValue(value: any): any {
  if (!value || typeof value !== 'object') return value;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('timestampValue' in value) return value.timestampValue;
  return null;
}

function fromDocument(document: any): LoadedPublicationRecord {
  const fields = document?.fields || {};
  const data: Record<string, any> = {};
  for (const [key, value] of Object.entries(fields)) data[key] = fromFirestoreValue(value);
  return {
    postId: String(data.postId || ''),
    requestKey: String(data.requestKey || ''),
    postVersion: String(data.postVersion || ''),
    requestedAt: String(data.requestedAt || ''),
    publishDate: data.publishDate ? String(data.publishDate) : null,
    state: String(data.state || 'failed') as PublicationState,
    attempt: Number(data.attempt || 0),
    ...(data.failedStage ? { failedStage: String(data.failedStage) as PublicationStage } : {}),
    ...(data.error ? { error: String(data.error) } : {}),
    ...(data.lastAttemptAt ? { lastAttemptAt: String(data.lastAttemptAt) } : {}),
    ...(data.completedAt ? { completedAt: String(data.completedAt) } : {}),
    ...(data.attemptId ? { attemptId: String(data.attemptId) } : {}),
    ...(data.workflowRunId ? { workflowRunId: String(data.workflowRunId) } : {}),
    ...(data.buildStatus ? { buildStatus: String(data.buildStatus) as PersistedPublicationRecord['buildStatus'] } : {}),
    ...(data.deploymentStatus ? { deploymentStatus: String(data.deploymentStatus) as PersistedPublicationRecord['deploymentStatus'] } : {}),
    ...(data.artifactVersion ? { artifactVersion: String(data.artifactVersion) } : {}),
    ...(data.callbackId ? { callbackId: String(data.callbackId) } : {}),
    ...(document?.updateTime ? { updateTime: String(document.updateTime) } : {}),
  };
}

function documentUrl(config: PublicationStoreConfig, requestKey: string) {
  return `${config.baseUrl}/projects/${encode(config.projectId)}/databases/${encode(config.databaseId)}/documents/publicationRequests/${encode(requestKey)}`;
}

function databaseUrl(config: PublicationStoreConfig) {
  return `${config.baseUrl}/projects/${encode(config.projectId)}/databases/${encode(config.databaseId)}`;
}

async function request(config: PublicationStoreConfig, url: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Authorization', `Bearer ${config.token}`);
  if (init.body) headers.set('Content-Type', 'application/json');
  const response = await fetch(url, { ...init, headers });
  if (!response.ok) {
    const body = await response.text();
    const error = new Error(`Publication request store failed (${response.status}): ${body || response.statusText}`) as Error & { status?: number };
    error.status = response.status;
    throw error;
  }
  return response;
}

export async function getPublicationRecord(config: PublicationStoreConfig, requestKey: string) {
  try {
    const response = await request(config, documentUrl(config, requestKey));
    return fromDocument(await response.json());
  } catch (error: any) {
    if (error?.status === 404) return null;
    throw error;
  }
}

export async function createPublicationRecordIfAbsent(
  config: PublicationStoreConfig,
  record: PersistedPublicationRecord,
) {
  return claimPublicationRecord(config, record, false);
}

export async function updatePublicationRecord(
  config: PublicationStoreConfig,
  record: PersistedPublicationRecord,
  _expectedUpdateTime?: string,
) {
  return updatePublicationRecordAtomically(config, record.requestKey, () => record);
}

async function beginTransaction(config: PublicationStoreConfig) {
  const response = await request(config, `${databaseUrl(config)}/documents:beginTransaction`, {
    method: 'POST',
    body: JSON.stringify({ options: { readWrite: {} } }),
  });
  const payload = await response.json();
  if (!payload.transaction) throw new Error('Firestore transaction token was not returned.');
  return String(payload.transaction);
}

async function rollbackTransaction(config: PublicationStoreConfig, transaction: string) {
  await request(config, `${databaseUrl(config)}/documents:rollback`, {
    method: 'POST',
    body: JSON.stringify({ transaction }),
  }).catch(() => undefined);
}

function boundedBackoff(attempt: number) {
  return new Promise((resolve) => setTimeout(resolve, Math.min(250 * (2 ** attempt), 2000)));
}

async function readInTransaction(config: PublicationStoreConfig, requestKey: string, transaction: string) {
  const response = await request(config, `${databaseUrl(config)}/documents:batchGet`, {
    method: 'POST',
    body: JSON.stringify({
      documents: [documentUrl(config, requestKey).replace(`${config.baseUrl}/`, '')],
      transaction,
    }),
  });
  const payload = await response.json();
  const item = Array.isArray(payload) ? payload[0] : null;
  return item?.found ? fromDocument(item.found) : null;
}

async function commitRecord(config: PublicationStoreConfig, record: PersistedPublicationRecord, transaction: string) {
  const response = await request(config, `${databaseUrl(config)}/documents:commit`, {
    method: 'POST',
    body: JSON.stringify({
      transaction,
      writes: [{
        update: {
          name: documentUrl(config, record.requestKey).replace(`${config.baseUrl}/`, ''),
          fields: toFirestoreFields(record),
        },
      }],
    }),
  });
  const payload = await response.json();
  return payload?.writeResults?.[0]?.updateTime
    ? { ...record, updateTime: String(payload.writeResults[0].updateTime) }
    : record;
}

export async function claimPublicationRecord(
  config: PublicationStoreConfig,
  candidate: PersistedPublicationRecord,
  allowRetry: boolean,
  maxAttempts = 6,
) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const transaction = await beginTransaction(config);
    try {
      const existing = await readInTransaction(config, candidate.requestKey, transaction);
      if (existing && (isActivePublicationState(existing.state) || (!allowRetry && existing.state === 'scheduled'))) {
        await rollbackTransaction(config, transaction);
        return { record: existing, created: false, claimed: false };
      }
      if (existing && !allowRetry) {
        await rollbackTransaction(config, transaction);
        return { record: existing, created: false, claimed: false };
      }
      const nextAttempt = existing ? existing.attempt + 1 : candidate.attempt;
      const nextRecord = {
        ...candidate,
        attempt: nextAttempt,
        requestedAt: existing?.requestedAt || candidate.requestedAt,
        attemptId: `${candidate.requestKey}:${nextAttempt}`,
      };
      const committed = await commitRecord(config, nextRecord, transaction);
      return { record: committed, created: !existing, claimed: true };
    } catch (error: any) {
      await rollbackTransaction(config, transaction);
      if (attempt + 1 >= maxAttempts) throw error;
      await boundedBackoff(attempt);
    }
  }
  throw new Error('Publication claim retry limit exceeded.');
}

export async function updatePublicationRecordAtomically(
  config: PublicationStoreConfig,
  requestKey: string,
  mutate: (current: LoadedPublicationRecord) => PersistedPublicationRecord,
  maxAttempts = 6,
) {
  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const transaction = await beginTransaction(config);
    try {
      const current = await readInTransaction(config, requestKey, transaction);
      if (!current) throw new Error(`Publication record not found: ${requestKey}`);
      const next = mutate(current);
      return await commitRecord(config, next, transaction);
    } catch (error: any) {
      await rollbackTransaction(config, transaction);
      if (attempt + 1 >= maxAttempts) throw error;
      await boundedBackoff(attempt);
    }
  }
  throw new Error('Publication update retry limit exceeded.');
}

export function isActivePublicationState(state: PublicationState) {
  return state === 'requested' || state === 'processing' || state === 'published';
}

export function createPersistedPublicationRecord(
  input: Omit<PersistedPublicationRecord, 'requestedAt'> & { requestedAt?: string },
  now = new Date(),
): PersistedPublicationRecord {
  return {
    ...input,
    requestedAt: input.requestedAt || now.toISOString(),
    lastAttemptAt: input.lastAttemptAt || now.toISOString(),
  };
}
