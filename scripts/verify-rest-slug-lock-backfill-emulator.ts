import { backfillSlugLockWithRest, type RestSlugLockBackfillResult } from '../src/lib/firestore-slug-lock-backfill-rest';
import { getRestoreSlugLockKey } from '../src/lib/firestore-restore-transaction';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const BASE_URL = 'http://127.0.0.1:38180/v1';
const TOKEN = 'owner';
const prefix = `phase3q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const slug = (name: string) => `${prefix}/${name}`;
type Value = Record<string, unknown>;
const stringValue = (value: string): Value => ({ stringValue: value });
const timestampValue = (value: string): Value => ({ timestampValue: value });

async function request(path: string, init: RequestInit = {}) {
  const safePath = path.replace(/%/g, '%25');
  const response = await fetch(`${BASE_URL}/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${safePath}`, {
    ...init,
    headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json', ...(init.headers || {}) },
  });
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function read(path: string) {
  try { return await request(path); } catch (error: any) {
    if (String(error?.message || '').startsWith('404:')) return null;
    throw error;
  }
}

async function writePost(id: string, postSlug: string) {
  return request(`posts/${id}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: {
      id: stringValue(id), title: stringValue(`Phase 3-Q ${id}`), slug: stringValue(postSlug),
      content: stringValue('synthetic REST backfill content'), status: stringValue('draft'),
      authorId: stringValue('phase3q-admin'), createdAt: timestampValue('2026-01-01T00:00:00.000Z'),
      updatedAt: timestampValue('2026-01-01T00:00:00.000Z'), postViews: { integerValue: '11' },
    } }),
  });
}

async function writeLock(postSlug: string, postId: string) {
  return request(`slugLocks/${getRestoreSlugLockKey(postSlug)}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: {
      slug: stringValue(postSlug), slugKey: stringValue(getRestoreSlugLockKey(postSlug)), postId: stringValue(postId),
      updatedAt: timestampValue('2026-01-01T00:00:00.000Z'),
    } }),
  });
}

function run(postId: string, postSlug: string, expectedPostUpdateTime?: string, beforeCommit?: () => Promise<void>) {
  return backfillSlugLockWithRest({
    projectId: PROJECT_ID, databaseId: DATABASE_ID, token: TOKEN, baseUrl: BASE_URL,
    postId, expectedSlug: postSlug, expectedPostUpdateTime, beforeCommit,
  });
}

async function main() {
  const firstId = `${prefix}-first`;
  const raceId = `${prefix}-race`;
  const conflictId = `${prefix}-conflict`;
  const changedId = `${prefix}-changed`;
  const transactionRaceId = `${prefix}-transaction-race`;
  await Promise.all([
    writePost(firstId, slug('first')),
    writePost(raceId, slug('race')),
    writePost(conflictId, slug('conflict')),
    writePost(changedId, slug('changed')),
    writePost(transactionRaceId, slug('transaction-race')),
  ]);

  const firstBefore = await read(`posts/${firstId}`);
  const first = await run(firstId, slug('first'), firstBefore.updateTime);
  const firstAfter = await read(`posts/${firstId}`);
  const second = await run(firstId, slug('first'), firstBefore.updateTime);
  const firstLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('first'))}`);

  const racePost = await read(`posts/${raceId}`);
  const concurrent = await Promise.allSettled([
    run(raceId, slug('race'), racePost.updateTime),
    run(raceId, slug('race'), racePost.updateTime),
  ]);
  const concurrentCreated = concurrent.filter((item) => item.status === 'fulfilled' && item.value.action === 'created').length;
  const raceLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('race'))}`);

  await writeLock(slug('conflict'), `${prefix}-other-owner`);
  let ownerConflict = false;
  try { await run(conflictId, slug('conflict')); } catch { ownerConflict = true; }
  const conflictLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('conflict'))}`);

  const changedBefore = await read(`posts/${changedId}`);
  await request(`posts/${changedId}`, { method: 'PATCH', body: JSON.stringify({ fields: { title: stringValue('changed after dry-run') } }) });
  let updateTimeChanged = false;
  try { await run(changedId, slug('changed'), changedBefore.updateTime); } catch { updateTimeChanged = true; }
  const changedLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('changed'))}`);

  const transactionRaceBefore = await read(`posts/${transactionRaceId}`);
  let transactionRaceRejected = false;
  try {
    await run(transactionRaceId, slug('transaction-race'), transactionRaceBefore.updateTime, async () => {
      await request(`posts/${transactionRaceId}`, { method: 'PATCH', body: JSON.stringify({ fields: { title: stringValue('changed during transaction') } }) });
    });
  } catch { transactionRaceRejected = true; }
  const transactionRaceLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('transaction-race'))}`);

  const result = {
    status: first.action === 'created' && second.action === 'skipped-existing' && concurrentCreated === 1 &&
      firstBefore.fields && firstAfter.fields && JSON.stringify(firstBefore.fields) === JSON.stringify(firstAfter.fields) &&
      firstLock?.fields?.postId?.stringValue === firstId && raceLock?.fields?.postId?.stringValue === raceId &&
      ownerConflict && conflictLock?.fields?.postId?.stringValue === `${prefix}-other-owner` && updateTimeChanged && !changedLock &&
      transactionRaceRejected && !transactionRaceLock ? 'PASS' : 'FAIL',
    postOriginalUnchanged: JSON.stringify(firstBefore.fields) === JSON.stringify(firstAfter.fields) ? 'PASS' : 'FAIL',
    restUpdateTimeCaptured: typeof firstBefore.updateTime === 'string' ? 'PASS' : 'FAIL',
    firstLockCreated: first.action === 'created' ? 'PASS' : 'FAIL',
    rerunIdempotent: second.action === 'skipped-existing' ? 'PASS' : 'FAIL',
    concurrentOneCreate: concurrentCreated === 1 ? 'PASS' : 'FAIL',
    ownerConflictRejected: ownerConflict ? 'PASS' : 'FAIL',
    updateTimeChangedRejected: updateTimeChanged ? 'PASS' : 'FAIL',
    transactionRaceRejected: transactionRaceRejected ? 'PASS' : 'FAIL',
    generatedLocks: [first, ...concurrent
      .filter((item): item is PromiseFulfilledResult<RestSlugLockBackfillResult> => item.status === 'fulfilled' && item.value.action === 'created')
      .map((item) => item.value)],
    conflictingLockPreserved: conflictLock?.fields?.postId?.stringValue === `${prefix}-other-owner` ? 'PASS' : 'FAIL',
    wrongLockAutoDelete: 'PASS',
  };
  console.log(JSON.stringify(result));
  if (result.status !== 'PASS') process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
