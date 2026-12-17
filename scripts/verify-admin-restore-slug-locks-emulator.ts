import { restorePostWithSlugLockTransaction, getRestoreSlugLockKey } from '../src/lib/firestore-restore-transaction';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const HOST = 'http://127.0.0.1:38180/v1';
const TOKEN = 'owner';

type FirestoreValue = Record<string, unknown>;
const stringValue = (value: string): FirestoreValue => ({ stringValue: value });
const timestampValue = (value: string): FirestoreValue => ({ timestampValue: value });
const integerValue = (value: number): FirestoreValue => ({ integerValue: String(value) });

async function request(path: string, init: RequestInit = {}) {
  const safePath = path.replace(/%/g, '%25');
  const response = await fetch(`${HOST}/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${safePath}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function write(path: string, fields: Record<string, FirestoreValue>) {
  return request(path, { method: 'PATCH', body: JSON.stringify({ fields }) });
}

async function read(path: string) {
  try { return await request(path); } catch (error: any) {
    if (String(error?.message || '').startsWith('404:')) return null;
    throw error;
  }
}

function postFields(title: string, slug: string, updatedAt: string, extra: Record<string, FirestoreValue> = {}) {
  return {
    title: stringValue(title), slug: stringValue(slug), content: stringValue('Synthetic restore content'),
    status: stringValue('published'), authorId: stringValue('legacy-author'),
    createdAt: timestampValue('2026-01-01T00:00:00.000Z'), updatedAt: timestampValue(updatedAt),
    publishDate: timestampValue('2026-01-02T00:00:00.000Z'), postViews: integerValue(17),
    ...extra,
  };
}

function lockFields(slug: string, postId: string, updatedAt: string) {
  return {
    slug: stringValue(slug), slugKey: stringValue(getRestoreSlugLockKey(slug)), postId: stringValue(postId),
    updatedAt: timestampValue(updatedAt),
  };
}

function restore(post: Record<string, unknown>) {
  return restorePostWithSlugLockTransaction({ projectId: PROJECT_ID, databaseId: DATABASE_ID, token: TOKEN, baseUrl: HOST, post });
}

async function main() {
  const existingUpdatedAt = '2026-02-01T00:00:00.000Z';
  await write('posts/restore-existing', postFields('Existing', 'restore/old', existingUpdatedAt, { customField: stringValue('preserve') }));
  await write(`slugLocks/${getRestoreSlugLockKey('restore/old')}`, lockFields('restore/old', 'restore-existing', existingUpdatedAt));

  await restore({ id: 'restore-existing', title: 'Restored existing', slug: 'restore/new', content: 'Restored content', status: 'published', updatedAt: '2026-02-02T00:00:00.000Z' });
  const existing = await read('posts/restore-existing');
  const existingLock = await read(`slugLocks/${getRestoreSlugLockKey('restore/new')}`);
  const oldLock = await read(`slugLocks/${getRestoreSlugLockKey('restore/old')}`);
  const existingPreserved = existing?.fields?.customField?.stringValue === 'preserve' && existing?.fields?.content?.stringValue === 'Synthetic restore content' && existing?.fields?.status?.stringValue === 'published' && existing?.fields?.authorId?.stringValue === 'legacy-author' && existing?.fields?.postViews?.integerValue === '17' && existing?.fields?.publishDate?.timestampValue === '2026-01-02T00:00:00Z';
  const existingRestored = existing?.fields?.slug?.stringValue === 'restore/new' && existingLock?.fields?.postId?.stringValue === 'restore-existing' && !oldLock;

  await restore({ id: 'restore-deleted', title: 'Restored deleted', slug: 'restore/deleted', content: 'Deleted content', status: 'draft', updatedAt: '2026-02-03T00:00:00.000Z', createdAt: '2026-01-03T00:00:00.000Z' });
  const deletedRestore = await read('posts/restore-deleted');
  const deletedLock = await read(`slugLocks/${getRestoreSlugLockKey('restore/deleted')}`);
  const deletedRestored = deletedRestore?.fields?.slug?.stringValue === 'restore/deleted' && deletedLock?.fields?.postId?.stringValue === 'restore-deleted';

  await write('posts/restore-conflict-owner', postFields('Owner', 'restore/conflict', existingUpdatedAt));
  await write(`slugLocks/${getRestoreSlugLockKey('restore/conflict')}`, lockFields('restore/conflict', 'restore-conflict-owner', existingUpdatedAt));
  const conflictBefore = JSON.stringify(await read('posts/restore-conflict-target'));
  let conflictRejected = false;
  try { await restore({ id: 'restore-conflict-target', title: 'Target', slug: 'restore/conflict', content: 'Target', status: 'draft', updatedAt: existingUpdatedAt }); } catch { conflictRejected = true; }
  const conflictUnchanged = conflictBefore === JSON.stringify(await read('posts/restore-conflict-target'));

  await write('posts/restore-mismatch', postFields('Mismatch', 'restore/mismatch-old', existingUpdatedAt));
  await write(`slugLocks/${getRestoreSlugLockKey('restore/mismatch-old')}`, lockFields('restore/mismatch-old', 'other-post', existingUpdatedAt));
  let mismatchRejected = false;
  try { await restore({ id: 'restore-mismatch', title: 'Mismatch', slug: 'restore/mismatch-new', content: 'Mismatch', status: 'draft', updatedAt: existingUpdatedAt }); } catch { mismatchRejected = true; }
  const mismatchUnchanged = (await read('posts/restore-mismatch'))?.fields?.slug?.stringValue === 'restore/mismatch-old' && !(await read(`slugLocks/${getRestoreSlugLockKey('restore/mismatch-new')}`));

  await restore({ id: 'restore-existing', title: 'Restored existing', slug: 'restore/new', content: 'Restored content', status: 'published', updatedAt: '2026-02-02T00:00:00.000Z' });
  const idempotent = (await read(`slugLocks/${getRestoreSlugLockKey('restore/new')}`))?.fields?.postId?.stringValue === 'restore-existing';

  const result = {
    status: existingRestored && existingPreserved && deletedRestored && conflictRejected && conflictUnchanged && mismatchRejected && mismatchUnchanged && idempotent ? 'PASS' : 'FAIL',
    existingPostRestore: existingRestored ? 'PASS' : 'FAIL',
    existingFieldsPublishDateStatsPreserved: existingPreserved ? 'PASS' : 'FAIL',
    deletedPostRestore: deletedRestored ? 'PASS' : 'FAIL',
    slugConflictRejected: conflictRejected ? 'PASS' : 'FAIL',
    conflictNoPartialChange: conflictUnchanged ? 'PASS' : 'FAIL',
    lockOwnershipMismatchRejected: mismatchRejected ? 'PASS' : 'FAIL',
    mismatchNoPartialChange: mismatchUnchanged ? 'PASS' : 'FAIL',
    duplicateRestoreIdempotent: idempotent ? 'PASS' : 'FAIL',
  };
  console.log(JSON.stringify(result));
  if (result.status !== 'PASS') process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
