import { connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, setDoc, Timestamp } from 'firebase/firestore';
import { deleteApp, getApps } from 'firebase/app';
import { auth, db } from '../src/lib/firebase';
import { createAdminPost, deleteAdminPost, getSlugLockKey, updateAdminPost } from '../src/lib/admin-firestore-writer';
import { readAdminPost } from '../src/lib/admin-firestore-reader';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const AUTH_EMULATOR = process.env.ROBO5_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:39299';
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = Number(process.env.ROBO5_FIRESTORE_EMULATOR_PORT ?? 38180);
const API_KEY = 'demo-api-key';
const suffix = Date.now().toString();
const POST_PREFIX = `phase3l-${suffix}`;
const slug = (name: string) => `${POST_PREFIX}/${name}`;
const ADMIN_EMAIL = `lock-admin-${suffix}@example.test`;
const USER_EMAIL = `lock-user-${suffix}@example.test`;
const PASSWORD = 'not-a-production-secret';

type FirestoreValue = Record<string, unknown>;
const stringValue = (value: string): FirestoreValue => ({ stringValue: value });
const timestampValue = (value: Date): FirestoreValue => ({ timestampValue: value.toISOString() });
const integerValue = (value: number): FirestoreValue => ({ integerValue: String(value) });
const arrayValue = (values: FirestoreValue[]): FirestoreValue[] => values;
const mapValue = (fields: Record<string, FirestoreValue>): FirestoreValue => ({ mapValue: { fields } });

async function jsonRequest(url: string, init: RequestInit = {}) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function createAuthUser(email: string) {
  return jsonRequest(`${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
}

async function seedDocument(path: string, fields: Record<string, FirestoreValue>) {
  await jsonRequest(`http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${path}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields }),
  });
}

function writerInput(title: string, slug: string) {
  return { title, slug, content: 'Synthetic writer content', status: 'draft' as const, description: 'Synthetic description', category: 'Emulator', tags: ['synthetic'] };
}

async function readLock(slug: string) {
  const snapshot = await getDoc(doc(db, 'slugLocks', getSlugLockKey(slug)));
  return snapshot.exists() ? snapshot.data() : null;
}

async function expectRejected(action: () => Promise<unknown>) {
  try { await action(); return false; } catch { return true; }
}

async function main() {
  connectAuthEmulator(auth, AUTH_EMULATOR, { disableWarnings: true });
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);

  const admin = await createAuthUser(ADMIN_EMAIL);
  const user = await createAuthUser(USER_EMAIL);
  const now = new Date();
  const past = new Date(now.getTime() - 86_400_000);
  await seedDocument(`users/${admin.localId}`, { email: stringValue(ADMIN_EMAIL), role: stringValue('admin'), createdAt: timestampValue(now) });
  const existingPostId = `${POST_PREFIX}-existing`;
  const newDraftId = `${POST_PREFIX}-new`;
  const changeMeId = `${POST_PREFIX}-change`;
  const reusedPostId = `${POST_PREFIX}-reused`;
  await seedDocument(`posts/${existingPostId}`, {
    title: stringValue('Original title'), slug: stringValue('original-post'), content: stringValue('Original content'),
    status: stringValue('published'), authorId: stringValue('legacy-author'), createdAt: timestampValue(past), updatedAt: timestampValue(past),
    publishDate: timestampValue(past), postViews: integerValue(7), customField: stringValue('must-survive'),
    titleHistory: { arrayValue: { values: arrayValue([mapValue({ oldTitle: stringValue('Very old'), newTitle: stringValue('Original title') })]) } },
  });

  await signInWithEmailAndPassword(auth, ADMIN_EMAIL, PASSWORD);
  const created = await createAdminPost(newDraftId, writerInput('New draft', slug('emulator-node')));
  const createdRead = await readAdminPost(newDraftId);
  const createdLock = await readLock(slug('emulator-node'));
  const draftCreate = created.id === newDraftId && createdRead?.status === 'draft' && createdLock?.postId === newDraftId;

  const before = await readAdminPost(existingPostId);
  if (!before) throw new Error('FAIL existing seed read');
  await updateAdminPost(existingPostId, writerInput('Renamed title', slug('renamed-post')));
  const after = await readAdminPost(existingPostId);
  const updatedLock = await readLock(slug('renamed-post'));
  const preserved = !!after && after.authorId === before.authorId && after.createdAt?.toMillis?.() === before.createdAt?.toMillis?.() &&
    after.publishDate?.toMillis?.() === before.publishDate?.toMillis?.() && after.postViews === before.postViews && after.customField === before.customField;
  const titleHistoryUpdated = Array.isArray(after?.titleHistory) && after.titleHistory.length === 2;
  const searchIndexUpdated = after?.searchIndex?.title?.includes('renamed') && after?.searchIndex?.slug?.includes('renamed');
  const legacyClaim = !!after && updatedLock?.postId === existingPostId && after.slug === slug('renamed-post');

  const occupiedSlugDenied = await expectRejected(() => createAdminPost(`${POST_PREFIX}-conflict`, writerInput('Conflict', slug('renamed-post'))));
  const raceInput = writerInput('Race title', slug('same-race-slug'));
  const raceResults = await Promise.allSettled([createAdminPost(`${POST_PREFIX}-race-a`, raceInput), createAdminPost(`${POST_PREFIX}-race-b`, raceInput)]);
  const raceWrites = raceResults.filter((result) => result.status === 'fulfilled').length;
  const slugConcurrency = raceWrites === 1;

  await createAdminPost(changeMeId, writerInput('Change me', slug('old-node')));
  await updateAdminPost(changeMeId, writerInput('Changed', slug('new-node')));
  const oldLock = await readLock(slug('old-node'));
  const newLock = await readLock(slug('new-node'));
  const slugChange = !oldLock && newLock?.postId === changeMeId;

  await deleteAdminPost(newDraftId);
  const deletedPost = await readAdminPost(newDraftId);
  const releasedLock = await readLock(slug('emulator-node'));
  const reused = await createAdminPost(reusedPostId, writerInput('Reused', slug('emulator-node')));
  const deleteAndReuse = !deletedPost && !releasedLock && reused.id === reusedPostId;

  await signOut(auth);
  await signInWithEmailAndPassword(auth, USER_EMAIL, PASSWORD);
  let normalUserDenied = false;
  try {
    await setDoc(doc(db, 'slugLocks', getSlugLockKey('dollar/unauthorized')), {
      slug: 'dollar/unauthorized', slugKey: getSlugLockKey('dollar/unauthorized'), postId: 'unauthorized', updatedAt: Timestamp.now(),
    });
  } catch (error: any) { normalUserDenied = error?.code === 'permission-denied'; }

  const result = {
    status: draftCreate && legacyClaim && preserved && titleHistoryUpdated && searchIndexUpdated && occupiedSlugDenied && slugConcurrency && slugChange && deleteAndReuse && normalUserDenied ? 'PASS' : 'FAIL',
    draftCreate: draftCreate ? 'PASS' : 'FAIL',
    legacyPostClaimed: legacyClaim ? 'PASS' : 'FAIL',
    existingFieldsAndStatsPreserved: preserved ? 'PASS' : 'FAIL',
    publishDatePreserved: after?.publishDate?.toMillis?.() === before.publishDate?.toMillis?.() ? 'PASS' : 'FAIL',
    titleHistoryUpdated: titleHistoryUpdated ? 'PASS' : 'FAIL',
    searchIndexUpdated: searchIndexUpdated ? 'PASS' : 'FAIL',
    occupiedSlugDenied: occupiedSlugDenied ? 'PASS' : 'FAIL',
    slugConcurrency: slugConcurrency ? 'PASS' : 'FAIL',
    raceSuccessfulWrites: raceWrites,
    slugChangeReleasesOldLock: slugChange ? 'PASS' : 'FAIL',
    deleteAndReuse: deleteAndReuse ? 'PASS' : 'FAIL',
    normalUserLockWriteDenied: normalUserDenied ? 'PASS' : 'FAIL',
  };
  console.log(JSON.stringify(result));
  await Promise.all(getApps().map(deleteApp));
  if (result.status !== 'PASS') process.exitCode = 1;
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
