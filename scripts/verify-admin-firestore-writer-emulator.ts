import { connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, setDoc, doc, Timestamp } from 'firebase/firestore';
import { auth, db } from '../src/lib/firebase';
import { deleteApp, getApps } from 'firebase/app';
import { createAdminPost, updateAdminPost } from '../src/lib/admin-firestore-writer';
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
const ADMIN_EMAIL = `writer-admin-${suffix}@example.test`;
const USER_EMAIL = `writer-user-${suffix}@example.test`;
const PASSWORD = 'not-a-production-secret';

type FirestoreValue = Record<string, unknown>;

const stringValue = (value: string): FirestoreValue => ({ stringValue: value });
const timestampValue = (value: Date): FirestoreValue => ({ timestampValue: value.toISOString() });
const integerValue = (value: number): FirestoreValue => ({ integerValue: String(value) });
const arrayValue = (values: FirestoreValue[]): FirestoreValue => ({ arrayValue: { values } });
const mapValue = (fields: Record<string, FirestoreValue>): FirestoreValue => ({ mapValue: { fields } });

async function jsonRequest(url: string, init: RequestInit = {}) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function createAuthUser(email: string) {
  return jsonRequest(
    `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
    },
  );
}

async function seedDocument(path: string, fields: Record<string, FirestoreValue>) {
  await jsonRequest(
    `http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${path}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({ fields }),
    },
  );
}

function writerInput(title: string, slug: string) {
  return {
    title,
    slug,
    content: 'Synthetic writer content',
    status: 'draft' as const,
    description: 'Synthetic description',
    category: 'Emulator',
    tags: ['synthetic'],
  };
}

async function main() {
  connectAuthEmulator(auth, AUTH_EMULATOR, { disableWarnings: true });
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);

  const admin = await createAuthUser(ADMIN_EMAIL);
  const user = await createAuthUser(USER_EMAIL);
  const now = new Date();
  const past = new Date(now.getTime() - 86_400_000);

  await seedDocument(`users/${admin.localId}`, {
    email: stringValue(ADMIN_EMAIL),
    role: stringValue('admin'),
    createdAt: timestampValue(now),
  });
  const existingPostId = `${POST_PREFIX}-existing`;
  const newDraftId = `${POST_PREFIX}-new`;
  await seedDocument(`posts/${existingPostId}`, {
    title: stringValue('Original title'),
    slug: stringValue('original-post'),
    content: stringValue('Original content'),
    status: stringValue('published'),
    authorId: stringValue('legacy-author'),
    createdAt: timestampValue(past),
    updatedAt: timestampValue(past),
    publishDate: timestampValue(past),
    postViews: integerValue(7),
    customField: stringValue('must-survive'),
    titleHistory: arrayValue([mapValue({ oldTitle: stringValue('Very old'), newTitle: stringValue('Original title') })]),
    searchIndex: mapValue({
      title: arrayValue([stringValue('original')]),
      slug: arrayValue([stringValue('original')]),
      tokens: arrayValue([stringValue('original')]),
    }),
  });

  await signInWithEmailAndPassword(auth, ADMIN_EMAIL, PASSWORD);
  const created = await createAdminPost(newDraftId, writerInput('New draft', slug('new-draft')));
  const createdRead = await readAdminPost(newDraftId);
  if (created.id !== newDraftId || createdRead?.authorId !== admin.localId || createdRead?.status !== 'draft') {
    throw new Error('FAIL draft create contract');
  }

  const before = await readAdminPost(existingPostId);
  if (!before) throw new Error('FAIL existing seed read');
  await updateAdminPost(existingPostId, writerInput('Renamed title', slug('renamed-post')));
  const after = await readAdminPost(existingPostId);
  if (!after) throw new Error('FAIL updated post read');
  const preserved =
    after.authorId === before.authorId &&
    after.createdAt?.toMillis?.() === before.createdAt?.toMillis?.() &&
    after.publishDate?.toMillis?.() === before.publishDate?.toMillis?.() &&
    after.postViews === before.postViews &&
    after.customField === before.customField;
  const titleHistoryUpdated = Array.isArray(after.titleHistory) && after.titleHistory.length === 2;
  const searchIndexUpdated = after.searchIndex?.title?.includes('renamed') && after.searchIndex?.slug?.includes('renamed');
  if (!preserved || !titleHistoryUpdated || !searchIndexUpdated) {
    throw new Error(`FAIL update preservation: ${JSON.stringify({ preserved, titleHistoryUpdated, searchIndexUpdated })}`);
  }

  const raceInput = writerInput('Race title', slug('same-race-slug'));
  const raceResults = await Promise.allSettled([
    createAdminPost(`${POST_PREFIX}-race-a`, raceInput),
    createAdminPost(`${POST_PREFIX}-race-b`, raceInput),
  ]);
  const raceWrites = raceResults.filter((result) => result.status === 'fulfilled').length;
  const slugConcurrency = raceWrites <= 1 ? 'PASS' : 'FAIL';

  await signOut(auth);
  await signInWithEmailAndPassword(auth, USER_EMAIL, PASSWORD);
  let normalUserDenied = false;
  try {
    await setDoc(doc(db, 'posts', 'normal-user-write'), {
      title: 'Unauthorized', slug: 'unauthorized', content: 'x', status: 'draft',
      authorId: user.localId, createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
    });
  } catch (error: any) {
    normalUserDenied = error?.code === 'permission-denied';
  }
  if (!normalUserDenied) throw new Error('FAIL normal user write was not denied');

  console.log(JSON.stringify({
    status: slugConcurrency === 'PASS' ? 'PASS' : 'FAIL',
    draftCreate: 'PASS',
    existingUpdate: 'PASS',
    createdAtAuthorIdPreserved: preserved,
    publishDatePreserved: after.publishDate?.toMillis?.() === before.publishDate?.toMillis?.(),
    titleHistoryUpdated,
    searchIndexUpdated,
    existingFieldsAndStatsPreserved: after.postViews === before.postViews && after.customField === before.customField,
    slugConcurrency,
    raceSuccessfulWrites: raceWrites,
    normalUserWriteDenied: normalUserDenied,
  }));
  await Promise.all(getApps().map(deleteApp));
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
