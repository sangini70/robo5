import { getRestoreSlugLockKey } from './firestore-restore-transaction';

type FirestoreValue =
  | { stringValue: string }
  | { timestampValue: string };

type FirestoreDocument = {
  name?: string;
  updateTime?: string;
  fields?: Record<string, FirestoreValue>;
};

export type RestSlugLockBackfillOptions = {
  projectId: string;
  databaseId: string;
  token: string;
  postId: string;
  expectedSlug: string;
  expectedPostUpdateTime?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
  /** Test-only hook used to create a post/lock race in the emulator. */
  beforeCommit?: () => Promise<void>;
};

export type RestSlugLockBackfillResult = {
  postId: string;
  slug: string;
  slugKey: string;
  postUpdateTime: string;
  action: 'created' | 'skipped-existing';
};

const DEFAULT_BASE_URL = 'https://firestore.googleapis.com/v1';
const EMULATOR_PROJECT_ID = 'robo5-admin-emulator';
const EMULATOR_DATABASE_ID = 'robo5-admin-emulator';

function getString(document: FirestoreDocument, field: string) {
  const value = document.fields?.[field];
  return value && 'stringValue' in value ? value.stringValue : undefined;
}

function documentName(projectId: string, databaseId: string, collection: string, id: string) {
  const encodedId = id.includes('%') ? id : encodeURIComponent(id);
  return `projects/${projectId}/databases/${databaseId}/documents/${collection}/${encodedId}`;
}

function getFoundDocuments(value: unknown): FirestoreDocument[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== 'object' || !('found' in item) || !item.found || typeof item.found !== 'object') return [];
    return [item.found as FirestoreDocument];
  });
}

function assertEmulatorTarget(options: RestSlugLockBackfillOptions) {
  if (options.projectId !== EMULATOR_PROJECT_ID || options.databaseId !== EMULATOR_DATABASE_ID) {
    throw new Error('REST SlugLock Backfill is restricted to the isolated emulator target.');
  }
}

function assertProductionApproval() {
  if (process.env.ROBO5_ALLOW_PRODUCTION_SLUGLOCK_BACKFILL !== 'I_UNDERSTAND_PRODUCTION_BACKFILL') {
    throw new Error('Production SlugLock Backfill requires explicit approval environment confirmation.');
  }
}

export function assertSlugLockBackfillTarget(options: RestSlugLockBackfillOptions) {
  if (options.projectId === EMULATOR_PROJECT_ID && options.databaseId === EMULATOR_DATABASE_ID) return;
  assertProductionApproval();
}

async function request(options: RestSlugLockBackfillOptions, path: string, init: RequestInit = {}) {
  const fetchImpl = options.fetchImpl || fetch;
  const safePath = path.replace(/%/g, '%25');
  const response = await fetchImpl(`${options.baseUrl || DEFAULT_BASE_URL}/${safePath}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${options.token}`,
      'Content-Type': 'application/json',
      ...(init.headers || {}),
    },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`Firestore REST Backfill request failed at ${path} (${response.status}): ${body}`);
  return body ? JSON.parse(body) : null;
}

async function readDocument(options: RestSlugLockBackfillOptions, name: string) {
  const fetchImpl = options.fetchImpl || fetch;
  const safeName = name.replace(/%/g, '%25');
  const response = await fetchImpl(`${options.baseUrl || DEFAULT_BASE_URL}/${safeName}`, {
    headers: { Authorization: `Bearer ${options.token}` },
  });
  if (response.status === 404) return null;
  const body = await response.text();
  if (!response.ok) throw new Error(`Firestore REST Backfill read failed (${response.status}): ${body}`);
  return body ? JSON.parse(body) as FirestoreDocument : null;
}

async function rollback(options: RestSlugLockBackfillOptions, transaction: string) {
  try {
    await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:rollback`, {
      method: 'POST', body: JSON.stringify({ transaction }),
    });
  } catch {
    // Preserve the original error and never compensate by deleting a lock.
  }
}

/** Reads only the post in a REST transaction and creates only a missing lock. */
export async function backfillSlugLockWithRest(options: RestSlugLockBackfillOptions): Promise<RestSlugLockBackfillResult> {
  assertSlugLockBackfillTarget(options);
  assertEmulatorTarget(options);
  const postId = options.postId.trim();
  const expectedSlug = options.expectedSlug.trim();
  if (!postId || !expectedSlug) throw new Error('REST Backfill requires postId and expectedSlug.');

  const slugKey = getRestoreSlugLockKey(expectedSlug);
  const postName = documentName(options.projectId, options.databaseId, 'posts', postId);
  const lockName = documentName(options.projectId, options.databaseId, 'slugLocks', slugKey);
  const existingLock = await readDocument(options, lockName);
  if (existingLock) {
    const lockPostId = getString(existingLock, 'postId');
    const lockSlug = getString(existingLock, 'slug');
    const lockSlugKey = getString(existingLock, 'slugKey');
    if (lockPostId !== postId || lockSlug !== expectedSlug || lockSlugKey !== slugKey) {
      throw new Error(`Existing Lock is inconsistent or owned by another post: ${expectedSlug}.`);
    }
  }

  const started = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:beginTransaction`, {
    method: 'POST', body: JSON.stringify({ options: { readWrite: {} } }),
  }) as { transaction?: string };
  if (!started.transaction) throw new Error('REST Backfill transaction did not start.');

  try {
    const batch = await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:batchGet`, {
      method: 'POST', body: JSON.stringify({ documents: [postName], transaction: started.transaction }),
    });
    const post = getFoundDocuments(batch)[0];
    if (!post) throw new Error(`Post does not exist: ${postId}.`);
    if (!post.updateTime) throw new Error(`Post has no updateTime: ${postId}.`);
    if (options.expectedPostUpdateTime && options.expectedPostUpdateTime !== post.updateTime) {
      throw new Error(`Post updateTime changed since dry-run: ${postId}.`);
    }
    if (getString(post, 'slug')?.trim() !== expectedSlug) {
      throw new Error(`Post slug changed since dry-run: ${postId}.`);
    }

    if (existingLock) {
      await rollback(options, started.transaction);
      return { postId, slug: expectedSlug, slugKey, postUpdateTime: post.updateTime, action: 'skipped-existing' };
    }

    await options.beforeCommit?.();
    await request(options, `projects/${options.projectId}/databases/${options.databaseId}/documents:commit`, {
      method: 'POST',
      body: JSON.stringify({
        transaction: started.transaction,
        writes: [{
          update: {
            name: lockName,
            fields: {
              slug: { stringValue: expectedSlug },
              slugKey: { stringValue: slugKey },
              postId: { stringValue: postId },
              updatedAt: { timestampValue: post.updateTime },
            },
          },
          currentDocument: { exists: false },
        }],
      }),
    });
    return { postId, slug: expectedSlug, slugKey, postUpdateTime: post.updateTime, action: 'created' };
  } catch (error) {
    await rollback(options, started.transaction);
    throw error;
  }
}
