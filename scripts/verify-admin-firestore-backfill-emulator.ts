import { connectAuthEmulator, signInWithEmailAndPassword } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../src/lib/firebase';
import { deleteApp, getApps } from 'firebase/app';
import { backfillAdminSlugLock, getSlugLockKey } from '../src/lib/admin-firestore-writer';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const AUTH_EMULATOR = 'http://127.0.0.1:39299';
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = 38180;
const API_KEY = 'demo-api-key';
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
const prefix = `phase3p-sdk-${suffix}`;
const adminEmail = `backfill-admin-${suffix}@example.test`;
const password = 'not-a-production-secret';
const slug = (name: string) => `${prefix}/${name}`;

type Value = Record<string, unknown>;
const stringValue = (value: string): Value => ({ stringValue: value });
const timestampValue = (value: string): Value => ({ timestampValue: value });

async function jsonRequest(url: string, init: RequestInit = {}) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function seedDocument(path: string, fields: Record<string, Value>) {
  const safePath = path.replace(/%/g, '%25');
  await jsonRequest(`http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${safePath}`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields }),
  });
}

async function updateDocumentField(path: string, fieldPath: string, value: Value) {
  const safePath = path.replace(/%/g, '%25');
  const query = new URLSearchParams({ 'updateMask.fieldPaths': fieldPath });
  await jsonRequest(`http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${safePath}?${query}`, {
    method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: JSON.stringify({ fields: { [fieldPath]: value } }),
  });
}

async function createAdmin() {
  const account = await jsonRequest(`${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: adminEmail, password, returnSecureToken: true }),
  });
  await seedDocument(`users/${account.localId}`, { email: stringValue(adminEmail), role: stringValue('admin') });
  await signInWithEmailAndPassword(auth, adminEmail, password);
}

async function seedPost(id: string, postSlug: string) {
  await seedDocument(`posts/${id}`, {
    id: stringValue(id), title: stringValue(`Backfill ${id}`), slug: stringValue(postSlug), content: stringValue('synthetic content'),
    status: stringValue('draft'), authorId: stringValue('synthetic-admin'), createdAt: timestampValue('2026-01-01T00:00:00.000Z'),
    updatedAt: timestampValue('2026-01-01T00:00:00.000Z'), postViews: { integerValue: '7' },
  });
}

async function seedLock(postSlug: string, postId: string) {
  await seedDocument(`slugLocks/${getSlugLockKey(postSlug)}`, {
    slug: stringValue(postSlug), slugKey: stringValue(getSlugLockKey(postSlug)), postId: stringValue(postId),
    updatedAt: timestampValue('2026-01-01T00:00:00.000Z'),
  });
}

async function readPost(id: string) {
  const snapshot = await getDoc(doc(db, 'posts', id));
  return snapshot.exists() ? snapshot.data() : null;
}

async function readLock(postSlug: string) {
  const snapshot = await getDoc(doc(db, 'slugLocks', getSlugLockKey(postSlug)));
  return snapshot.exists() ? snapshot.data() : null;
}

function postFingerprint(post: Record<string, any> | null) {
  if (!post) return null;
  return JSON.stringify({ title: post.title, slug: post.slug, content: post.content, status: post.status, authorId: post.authorId, postViews: post.postViews, updatedAt: post.updatedAt?.toMillis?.() });
}

async function main() {
  connectAuthEmulator(auth, AUTH_EMULATOR, { disableWarnings: true });
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);
  await createAdmin();

  const firstId = `${prefix}-first`;
  const concurrentId = `${prefix}-concurrent`;
  const conflictId = `${prefix}-conflict`;
  const changedId = `${prefix}-changed`;
  await Promise.all([
    seedPost(firstId, slug('first')),
    seedPost(concurrentId, slug('concurrent')),
    seedPost(conflictId, slug('conflict')),
    seedPost(changedId, slug('changed')),
  ]);

  const before = postFingerprint(await readPost(firstId));
  const first = await backfillAdminSlugLock(firstId, slug('first'));
  const second = await backfillAdminSlugLock(firstId, slug('first'));
  const concurrent = await Promise.all([
    backfillAdminSlugLock(concurrentId, slug('concurrent')),
    backfillAdminSlugLock(concurrentId, slug('concurrent')),
  ]);
  const after = postFingerprint(await readPost(firstId));

  await seedLock(slug('conflict'), `${prefix}-other-owner`);
  let conflictRejected = false;
  try { await backfillAdminSlugLock(conflictId, slug('conflict')); } catch { conflictRejected = true; }
  const conflictLock = await readLock(slug('conflict'));

  const changedBefore = await readPost(changedId);
  await updateDocumentField(`posts/${changedId}`, 'updatedAt', timestampValue('2026-03-01T00:00:00.000Z'));
  let updateTimeRejected = false;
  try {
    const expected = changedBefore?.updatedAt?.toDate?.().toISOString();
    await backfillAdminSlugLock(changedId, slug('changed'), expected);
  } catch { updateTimeRejected = true; }
  const changedLock = await readLock(slug('changed'));

  const oneConcurrentCreate = concurrent.filter((item) => item.action === 'created').length === 1;
  const result = {
    status: before === after && first.action === 'created' && second.action === 'skipped-existing' && oneConcurrentCreate &&
      conflictRejected && conflictLock?.postId === `${prefix}-other-owner` && updateTimeRejected && !changedLock ? 'PASS' : 'FAIL',
    postOriginalUnchanged: before === after ? 'PASS' : 'FAIL',
    firstLockCreated: first.action === 'created' ? 'PASS' : 'FAIL',
    rerunIdempotent: second.action === 'skipped-existing' ? 'PASS' : 'FAIL',
    concurrentOneCreate: oneConcurrentCreate ? 'PASS' : 'FAIL',
    otherOwnerNotOverwritten: conflictRejected && conflictLock?.postId === `${prefix}-other-owner` ? 'PASS' : 'FAIL',
    updatedAtConflictRejected: updateTimeRejected ? 'PASS' : 'FAIL',
    createdLocks: [first, ...concurrent.filter((item) => item.action === 'created')],
    partialFailurePreserved: conflictRejected ? 'PASS' : 'FAIL',
    wrongLockAutoDelete: conflictLock?.postId === `${prefix}-other-owner` ? 'PASS' : 'FAIL',
  };
  console.log(JSON.stringify(result));
  await Promise.all(getApps().map(deleteApp));
  if (result.status !== 'PASS') process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
