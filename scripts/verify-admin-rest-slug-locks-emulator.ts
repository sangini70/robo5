import {
  applyPostWithSlugLockTransaction,
  deletePostWithSlugLockTransaction,
  getRestoreSlugLockKey,
} from '../src/lib/firestore-restore-transaction';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const BASE_URL = 'http://127.0.0.1:38180/v1';
const TOKEN = 'owner';
const suffix = Date.now().toString();
const prefix = `phase3m-${suffix}`;
const slug = (name: string) => `${prefix}/${name}`;

type Value = Record<string, unknown>;
const stringValue = (value: string): Value => ({ stringValue: value });
const timestampValue = (value: string): Value => ({ timestampValue: value });
const integerValue = (value: number): Value => ({ integerValue: String(value) });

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

async function write(path: string, fields: Record<string, Value>) {
  return request(path, { method: 'PATCH', body: JSON.stringify({ fields }) });
}

async function read(path: string) {
  try { return await request(path); } catch (error: any) {
    if (String(error?.message || '').startsWith('404:')) return null;
    throw error;
  }
}

function post(id: string, title: string, postSlug: string, status = 'draft') {
  return {
    id,
    title,
    slug: postSlug,
    content: 'REST synthetic content',
    status,
    authorId: 'rest-admin',
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-02-01T00:00:00.000Z',
    publishDate: null,
    postViews: 13,
    customField: 'must-survive',
  };
}

function lockFields(postSlug: string, postId: string) {
  return {
    slug: stringValue(postSlug),
    slugKey: stringValue(getRestoreSlugLockKey(postSlug)),
    postId: stringValue(postId),
    updatedAt: timestampValue('2026-02-01T00:00:00.000Z'),
  };
}

function apply(postData: Record<string, unknown>, mode: 'create' | 'update') {
  return applyPostWithSlugLockTransaction({
    projectId: PROJECT_ID,
    databaseId: DATABASE_ID,
    token: TOKEN,
    baseUrl: BASE_URL,
    post: postData,
    mode,
    preserveFields: ['createdAt', 'authorId', 'postViews', 'impressions', 'clicks', 'dailyViews', 'dailyImpressions', 'dailyClicks', 'googleIndexStatus', 'naverIndexStatus'],
  });
}

async function main() {
  const postId = `${prefix}-post`;
  const first = post(postId, 'REST create', slug('first'));
  await apply(first, 'create');
  const created = await read(`posts/${postId}`);
  const createdLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('first'))}`);
  const createOk = created?.fields?.slug?.stringValue === slug('first') && createdLock?.fields?.postId?.stringValue === postId;

  await apply({ ...post(postId, 'REST update', slug('second')), id: postId, content: 'Updated content' }, 'update');
  const updated = await read(`posts/${postId}`);
  const nextLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('second'))}`);
  const oldLock = await read(`slugLocks/${getRestoreSlugLockKey(slug('first'))}`);
  const updateOk = updated?.fields?.slug?.stringValue === slug('second') && updated?.fields?.postViews?.integerValue === '13' && nextLock?.fields?.postId?.stringValue === postId && !oldLock;

  const raceSlug = slug('race');
  const raceResults = await Promise.allSettled([
    apply(post(`${prefix}-race-a`, 'Race A', raceSlug), 'create'),
    apply(post(`${prefix}-race-b`, 'Race B', raceSlug), 'create'),
  ]);
  const raceWrites = raceResults.filter((result) => result.status === 'fulfilled').length;

  const conflictId = `${prefix}-conflict`;
  await write(`posts/${prefix}-owner`, {
    title: stringValue('Owner'), slug: stringValue(slug('occupied')), content: stringValue('Owner'), status: stringValue('draft'),
    authorId: stringValue('owner'), createdAt: timestampValue('2026-01-01T00:00:00.000Z'), updatedAt: timestampValue('2026-02-01T00:00:00.000Z'),
  });
  await write(`slugLocks/${getRestoreSlugLockKey(slug('occupied'))}`, lockFields(slug('occupied'), `${prefix}-owner`));
  let conflictRejected = false;
  try { await apply(post(conflictId, 'Conflict', slug('occupied')), 'create'); } catch { conflictRejected = true; }
  const conflictUnchanged = !(await read(`posts/${conflictId}`));

  await deletePostWithSlugLockTransaction({ projectId: PROJECT_ID, databaseId: DATABASE_ID, token: TOKEN, baseUrl: BASE_URL, postId });
  const deleted = !(await read(`posts/${postId}`)) && !(await read(`slugLocks/${getRestoreSlugLockKey(slug('second'))}`));
  await apply(post(`${prefix}-reuse`, 'Reuse', slug('second')), 'create');
  const reused = !!(await read(`slugLocks/${getRestoreSlugLockKey(slug('second'))}`));

  const result = {
    status: createOk && updateOk && raceWrites === 1 && conflictRejected && conflictUnchanged && deleted && reused ? 'PASS' : 'FAIL',
    restCreateAndLock: createOk ? 'PASS' : 'FAIL',
    restUpdateAndLockMove: updateOk ? 'PASS' : 'FAIL',
    existingStatsPreserved: updated?.fields?.postViews?.integerValue === '13' ? 'PASS' : 'FAIL',
    concurrentSlugWrites: raceWrites === 1 ? 'PASS' : 'FAIL',
    slugConflictRejected: conflictRejected ? 'PASS' : 'FAIL',
    conflictNoPartialPost: conflictUnchanged ? 'PASS' : 'FAIL',
    deleteReleasesLock: deleted ? 'PASS' : 'FAIL',
    slugReuse: reused ? 'PASS' : 'FAIL',
  };
  console.log(JSON.stringify(result));
  if (result.status !== 'PASS') process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
