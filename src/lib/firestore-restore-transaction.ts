type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { mapValue: { fields: Record<string, FirestoreValue> } }
  | { arrayValue: { values: FirestoreValue[] } };

type FirestoreDocument = {
  name?: string;
  fields?: Record<string, FirestoreValue>;
};

type RestoreOptions = {
  projectId: string;
  databaseId: string;
  token: string;
  post: Record<string, unknown>;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  mode?: 'restore' | 'create' | 'update';
  preserveFields?: string[];
};

const DEFAULT_BASE_URL = 'https://firestore.googleapis.com/v1';
const PRESERVED_OPERATIONAL_FIELDS = [
  'content',
  'status',
  'authorId',
  'createdAt',
  'publishDate',
  'publishHour',
  'titleHistory',
  'postViews',
  'impressions',
  'clicks',
  'dailyViews',
  'dailyImpressions',
  'dailyClicks',
  'googleIndexStatus',
  'naverIndexStatus',
];

export function getRestoreSlugLockKey(slug: string) {
  return encodeURIComponent(slug.trim().toLowerCase());
}

function normalizeTimestamp(value: unknown): string | null {
  if (typeof value === 'string') {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }
  return null;
}

function encodeValue(value: unknown, fieldPath = ''): FirestoreValue | undefined {
  if (value === undefined) return undefined;
  const fieldName = fieldPath.split('.').pop() || fieldPath;
  if (['createdAt', 'updatedAt', 'publishDate', 'changedAt'].includes(fieldName)) {
    if (value === null) return { nullValue: null };
    const timestamp = normalizeTimestamp(value);
    if (!timestamp) throw new Error(`Restore field ${fieldName} must be an ISO timestamp.`);
    return { timestampValue: timestamp };
  }
  if (value === null) return { nullValue: null };
  if (Array.isArray(value)) {
    return { arrayValue: { values: value.map((item, index) => encodeValue(item, `${fieldPath}.${index}`)).filter(Boolean) as FirestoreValue[] } };
  }
  switch (typeof value) {
    case 'string': return { stringValue: value };
    case 'number': return Number.isInteger(value) ? { integerValue: String(value) } : { doubleValue: value };
    case 'boolean': return { booleanValue: value };
    case 'object': {
      const fields: Record<string, FirestoreValue> = {};
      for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
        const encoded = encodeValue(nested, fieldPath ? `${fieldPath}.${key}` : key);
        if (encoded) fields[key] = encoded;
      }
      return { mapValue: { fields } };
    }
    default: return { stringValue: String(value) };
  }
}

function encodeFields(data: Record<string, unknown>) {
  const fields: Record<string, FirestoreValue> = {};
  for (const [key, value] of Object.entries(data)) {
    const encoded = encodeValue(value, key);
    if (encoded) fields[key] = encoded;
  }
  return fields;
}

function decodeValue(value: FirestoreValue): unknown {
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('nullValue' in value) return null;
  if ('timestampValue' in value) return value.timestampValue;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(decodeValue);
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields || {}).map(([key, nested]) => [key, decodeValue(nested)]));
  return undefined;
}

function decodeFields(document?: FirestoreDocument) {
  return Object.fromEntries(Object.entries(document?.fields || {}).map(([key, value]) => [key, decodeValue(value)]));
}

function documentName(projectId: string, databaseId: string, collection: string, id: string) {
  // Slug lock keys already contain the encoded "%2F" separator. Encoding the
  // percent sign a second time would address a different Firestore document.
  const encodedId = id.includes('%') ? id : encodeURIComponent(id);
  return `projects/${projectId}/databases/${databaseId}/documents/${collection}/${encodedId}`;
}

async function request(options: Omit<RestoreOptions, 'post'>, path: string, init: RequestInit = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const response = await fetchImpl(`${options.baseUrl || DEFAULT_BASE_URL}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${options.token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Firestore restore request failed (${response.status}): ${body || response.statusText}`);
  }
  return response.json();
}

function getFoundDocuments(value: unknown): FirestoreDocument[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => (item && typeof item === 'object' && 'found' in item ? [(item as { found: FirestoreDocument }).found] : []));
}

function getDocumentByName(documents: FirestoreDocument[], name: string) {
  return documents.find((document) => document.name === name);
}

/** Restores one post and its slug lock in one Firestore REST transaction. */
async function applyPostWithSlugLockTransactionOnce(options: RestoreOptions) {
  const { post } = options;
  const id = typeof post.id === 'string' ? post.id.trim() : '';
  const slug = typeof post.slug === 'string' ? post.slug.trim() : '';
  if (!id) throw new Error('Restore post must include a string id.');
  if (!slug) throw new Error('Restore post must include a non-empty string slug.');

  const postName = documentName(options.projectId, options.databaseId, 'posts', id);
  const nextLockKey = getRestoreSlugLockKey(slug);
  const nextLockName = documentName(options.projectId, options.databaseId, 'slugLocks', nextLockKey);

  const transactionResult = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:beginTransaction`, {
    method: 'POST',
    body: JSON.stringify({ options: { readWrite: {} } }),
  }) as { transaction?: string };
  const transaction = transactionResult.transaction;
  if (!transaction) throw new Error('Firestore restore transaction did not start.');

  try {
    const currentPostName = postName;
    const currentPostLockName = documentName(options.projectId, options.databaseId, 'slugLocks', getRestoreSlugLockKey(slug));
    const batch = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:batchGet`, {
      method: 'POST',
      body: JSON.stringify({ documents: [currentPostName, currentPostLockName], transaction }),
    });
    const found = getFoundDocuments(batch);
    const currentPost = getDocumentByName(found, currentPostName);
    if (options.mode === 'create' && currentPost) {
      throw new Error(`Post ID is already in use: ${id}.`);
    }
    if (options.mode === 'update' && !currentPost) {
      throw new Error(`Post does not exist: ${id}.`);
    }
    const currentPostData = decodeFields(currentPost);
    const currentSlug = typeof currentPostData.slug === 'string' ? currentPostData.slug : '';
    const previousLockName = currentSlug && currentSlug !== slug
      ? documentName(options.projectId, options.databaseId, 'slugLocks', getRestoreSlugLockKey(currentSlug))
      : null;

    let previousLock: FirestoreDocument | undefined;
    if (previousLockName) {
      const previousBatch = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:batchGet`, {
        method: 'POST',
        body: JSON.stringify({ documents: [previousLockName], transaction }),
      });
      previousLock = getDocumentByName(getFoundDocuments(previousBatch), previousLockName);
    }

    const targetLock = getDocumentByName(found, currentPostLockName);
    const targetLockData = decodeFields(targetLock);
    if (targetLock && targetLockData.postId !== id) {
      throw new Error(`Slug lock conflict: ${slug} is owned by another post.`);
    }
    if (previousLock && decodeFields(previousLock).postId !== id) {
      throw new Error(`Slug lock ownership mismatch for previous slug: ${currentSlug}.`);
    }

    const merged = { ...currentPostData, ...post };
    delete merged.id;
    merged.slug = slug;
    if (currentPost) {
      for (const field of options.preserveFields || PRESERVED_OPERATIONAL_FIELDS) {
        if (field in currentPostData) merged[field] = currentPostData[field];
      }
    }
    const updatedAt = normalizeTimestamp(merged.updatedAt);
    if (!updatedAt) throw new Error('Restore post must include a valid updatedAt timestamp.');
    merged.updatedAt = updatedAt;

    const writes: Array<Record<string, unknown>> = [];
    if (previousLockName && previousLockName !== nextLockName) {
      writes.push({ delete: previousLockName });
    }
    writes.push({ update: { name: postName, fields: encodeFields(merged) } });
    writes.push({
      update: {
        name: nextLockName,
        fields: encodeFields({ slug, slugKey: nextLockKey, postId: id, updatedAt }),
      },
    });

    const result = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:commit`, {
      method: 'POST',
      body: JSON.stringify({ transaction, writes }),
    });
    return { id, slug, slugKey: nextLockKey, writes: writes.length, result };
  } catch (error) {
    try {
      await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:rollback`, {
        method: 'POST',
        body: JSON.stringify({ transaction }),
      });
    } catch {
      // The original transaction error is the actionable result.
    }
    throw error;
  }
}

const MAX_TRANSACTION_ABORT_RETRIES = 5;

function isRetryableTransactionAbort(error: unknown) {
  return error instanceof Error
    && /Firestore restore request failed \(409\):[\s\S]*"status"\s*:\s*"ABORTED"/.test(error.message);
}

/**
 * Retries only Firestore's explicit ABORTED transaction result. Each retry
 * starts a new transaction after the previous attempt has been rolled back;
 * application conflicts and other errors remain terminal.
 */
export async function applyPostWithSlugLockTransaction(options: RestoreOptions) {
  for (let attempt = 0; attempt < MAX_TRANSACTION_ABORT_RETRIES; attempt += 1) {
    try {
      return await applyPostWithSlugLockTransactionOnce(options);
    } catch (error) {
      const canRetry = isRetryableTransactionAbort(error) && attempt < MAX_TRANSACTION_ABORT_RETRIES - 1;
      if (!canRetry) throw error;
      const backoffMs = 25 * (2 ** attempt);
      const jitterMs = Math.floor(Math.random() * 25);
      await new Promise((resolve) => setTimeout(resolve, backoffMs + jitterMs));
    }
  }
  throw new Error('Unreachable transaction retry state.');
}

export const restorePostWithSlugLockTransaction = applyPostWithSlugLockTransaction;

/** Deletes one post and its owned slug lock in the same REST transaction. */
export async function deletePostWithSlugLockTransaction(options: Omit<RestoreOptions, 'post'> & { postId: string }) {
  const postName = documentName(options.projectId, options.databaseId, 'posts', options.postId);
  const transactionResult = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:beginTransaction`, {
    method: 'POST',
    body: JSON.stringify({ options: { readWrite: {} } }),
  }) as { transaction?: string };
  const transaction = transactionResult.transaction;
  if (!transaction) throw new Error('Firestore delete transaction did not start.');

  try {
    const batch = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:batchGet`, {
      method: 'POST',
      body: JSON.stringify({ documents: [postName], transaction }),
    });
    const currentPost = getDocumentByName(getFoundDocuments(batch), postName);
    if (!currentPost) {
      await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:rollback`, {
        method: 'POST',
        body: JSON.stringify({ transaction }),
      });
      return { id: options.postId, deleted: false };
    }

    const currentPostData = decodeFields(currentPost);
    const currentSlug = typeof currentPostData.slug === 'string' ? currentPostData.slug.trim() : '';
    const writes: Array<Record<string, unknown>> = [{ delete: postName }];
    if (currentSlug) {
      const lockName = documentName(options.projectId, options.databaseId, 'slugLocks', getRestoreSlugLockKey(currentSlug));
      const lockBatch = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:batchGet`, {
        method: 'POST',
        body: JSON.stringify({ documents: [lockName], transaction }),
      });
      const lock = getDocumentByName(getFoundDocuments(lockBatch), lockName);
      if (lock) {
        const lockData = decodeFields(lock);
        if (lockData.postId !== options.postId) {
          throw new Error(`Slug lock ownership mismatch for ${currentSlug}.`);
        }
        writes.push({ delete: lockName });
      }
    }

    return {
      id: options.postId,
      deleted: true,
      result: await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:commit`, {
        method: 'POST',
        body: JSON.stringify({ transaction, writes }),
      }),
    };
  } catch (error) {
    try {
      await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:rollback`, {
        method: 'POST',
        body: JSON.stringify({ transaction }),
      });
    } catch {
      // Preserve the original transaction error.
    }
    throw error;
  }
}
