import { connectAuthEmulator, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc } from 'firebase/firestore';
import { deleteApp, getApps } from 'firebase/app';
import { auth, db } from '../src/lib/firebase';
import {
  assertAdminUser,
  listAdminPosts,
  readAdminPost,
  searchAdminPosts,
} from '../src/lib/admin-firestore-reader';

// These are only URL path namespaces inside the localhost Emulator. No
// request is sent to the corresponding production endpoints.
const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const AUTH_EMULATOR = process.env.ROBO5_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:39299';
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = Number(process.env.ROBO5_FIRESTORE_EMULATOR_PORT ?? 38180);
const API_KEY = 'demo-api-key';
const ADMIN_EMAIL = 'emulator-admin@example.test';
const USER_EMAIL = 'emulator-user@example.test';
const PASSWORD = 'not-a-production-secret';

type FirestoreValue = Record<string, unknown>;

function stringValue(value: string): FirestoreValue {
  return { stringValue: value };
}

function timestampValue(value: Date): FirestoreValue {
  return { timestampValue: value.toISOString() };
}

function integerValue(value: number): FirestoreValue {
  return { integerValue: String(value) };
}

function mapValue(fields: Record<string, FirestoreValue>): FirestoreValue {
  return { mapValue: { fields } };
}

function postFields(index: number, status: 'draft' | 'published' = 'draft') {
  const updatedAt = new Date(Date.UTC(2026, 10, 12, 0, index, 0));
  return {
    title: stringValue(`Emulator article ${index}`),
    slug: stringValue(`emulator/article-${index}`),
    content: stringValue(`Synthetic content ${index}`),
    status: stringValue(status),
    authorId: stringValue('emulator-admin'),
    createdAt: timestampValue(updatedAt),
    updatedAt: timestampValue(updatedAt),
    postViews: integerValue(0),
    searchIndex: mapValue({
      title: { arrayValue: { values: [stringValue('emulator'), stringValue(`article`)] } },
      slug: { arrayValue: { values: [stringValue('emulator'), stringValue('article')] } },
      tokens: {
        arrayValue: {
          values: [stringValue('e'), stringValue('em'), stringValue('emu'), stringValue('emulator')],
        },
      },
    }),
  };
}

async function jsonRequest(url: string, init: RequestInit = {}) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) {
    throw new Error(`${response.status} ${response.statusText}: ${body}`);
  }
  return body ? JSON.parse(body) : null;
}

async function createAuthUser(email: string) {
  try {
    return await jsonRequest(
      `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
      },
    );
  } catch (error) {
    if (!String(error).includes('EMAIL_EXISTS')) throw error;
    return jsonRequest(
      `${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
      },
    );
  }
}

async function seedDocument(path: string, fields: Record<string, FirestoreValue>) {
  await jsonRequest(
    `http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${path}`,
    {
      method: 'PATCH',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer owner',
      },
      body: JSON.stringify({ fields }),
    },
  );
}

async function main() {
  connectAuthEmulator(auth, AUTH_EMULATOR, { disableWarnings: true });
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);

  const admin = await createAuthUser(ADMIN_EMAIL);
  const user = await createAuthUser(USER_EMAIL);

  await seedDocument(`users/${admin.localId}`, {
    email: stringValue(ADMIN_EMAIL),
    role: stringValue('admin'),
    createdAt: timestampValue(new Date()),
  });

  await seedDocument('posts/draft-0', postFields(0, 'draft'));
  await seedDocument('posts/published-0', postFields(0, 'published'));
  for (let index = 1; index <= 21; index += 1) {
    await seedDocument(`posts/post-${index}`, postFields(index));
  }

  await signInWithEmailAndPassword(auth, ADMIN_EMAIL, PASSWORD);
  await assertAdminUser();

  const draft = await readAdminPost('post-1');
  if (!draft || draft.status !== 'draft') throw new Error('FAIL admin draft read');

  const firstPage = await listAdminPosts(null, 10);
  if (firstPage.posts.length !== 10 || !firstPage.hasMore || !firstPage.nextCursor) {
    throw new Error(`FAIL first page: ${firstPage.posts.length}/${firstPage.hasMore}`);
  }
  const secondPage = await listAdminPosts(firstPage.nextCursor, 10);
  if (secondPage.posts.length !== 10 || !secondPage.hasMore || !secondPage.nextCursor) {
    throw new Error(`FAIL second page: ${secondPage.posts.length}/${secondPage.hasMore}`);
  }
  const thirdPage = await listAdminPosts(secondPage.nextCursor, 10);
  if (thirdPage.posts.length !== 3 || thirdPage.hasMore) {
    throw new Error(`FAIL third page: ${thirdPage.posts.length}/${thirdPage.hasMore}`);
  }

  const matches = await searchAdminPosts('emulator');
  if (matches.length !== 23) throw new Error(`FAIL search count: ${matches.length}`);

  await signOut(auth);
  let unauthenticatedDenied = false;
  try {
    await getDoc(doc(db, 'posts', 'post-1'));
  } catch (error: any) {
    unauthenticatedDenied = error?.code === 'permission-denied';
  }
  if (!unauthenticatedDenied) throw new Error('FAIL unauthenticated draft access was not denied');

  await signInWithEmailAndPassword(auth, USER_EMAIL, PASSWORD);
  let userDenied = false;
  try {
    await getDoc(doc(db, 'posts', 'post-1'));
  } catch (error: any) {
    userDenied = error?.code === 'permission-denied';
  }
  if (!userDenied) throw new Error('FAIL normal user draft access was not denied');

  console.log(JSON.stringify({
    status: 'PASS',
    project: PROJECT_ID,
    adminDraftRead: true,
    pages: [firstPage.posts.length, secondPage.posts.length, thirdPage.posts.length],
    searchMatches: matches.length,
    unauthenticatedDraftDenied: unauthenticatedDenied,
    normalUserDraftDenied: userDenied,
  }));
  await Promise.all(getApps().map(deleteApp));
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
