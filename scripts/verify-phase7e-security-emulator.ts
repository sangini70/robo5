import { connectAuthEmulator, createUserWithEmailAndPassword, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDoc, setDoc, Timestamp, updateDoc } from 'firebase/firestore';
import { deleteApp, getApps } from 'firebase/app';
import { auth, db } from '../src/lib/firebase';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const AUTH_EMULATOR = process.env.ROBO5_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:39299';
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = Number(process.env.ROBO5_FIRESTORE_EMULATOR_PORT ?? 38180);
const API_KEY = 'demo-api-key';
const PASSWORD = 'not-a-production-secret';

type FirestoreValue = Record<string, unknown>;
const stringValue = (value: string): FirestoreValue => ({ stringValue: value });
const timestampValue = (value: Date): FirestoreValue => ({ timestampValue: value.toISOString() });
const integerValue = (value: number): FirestoreValue => ({ integerValue: String(value) });

async function request(url: string, init: RequestInit = {}) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function createUser(email: string) {
  return request(`${AUTH_EMULATOR}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${API_KEY}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: PASSWORD, returnSecureToken: true }),
  });
}

async function seed(path: string, fields: Record<string, FirestoreValue>) {
  await request(`http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/${path}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields }),
  });
}

async function denied(action: () => Promise<unknown>) {
  try { await action(); return false; } catch (error: any) { return error?.code === 'permission-denied'; }
}

async function main() {
  connectAuthEmulator(auth, AUTH_EMULATOR, { disableWarnings: true });
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);
  const suffix = Date.now();
  const userEmail = `phase7e-user-${suffix}@example.test`;
  const user = await createUser(userEmail);
  const now = new Date();
  const future = new Date(now.getTime() + 86_400_000);
  const postPath = `posts/phase7e-${suffix}`;
  await seed(`users/${user.localId}`, { email: stringValue(userEmail), role: stringValue('user'), createdAt: timestampValue(now) });
  await seed(postPath, {
    title: stringValue('Future security fixture'), slug: stringValue(`phase7e-${suffix}`), content: stringValue('synthetic'),
    status: stringValue('published'), authorId: stringValue(user.localId), createdAt: timestampValue(now), updatedAt: timestampValue(now),
    publishDate: timestampValue(future), postViews: integerValue(0),
  });

  await signOut(auth);
  const unauthFutureDenied = await denied(() => getDoc(doc(db, 'posts', postPath.split('/')[1])));
  await signInWithEmailAndPassword(auth, userEmail, PASSWORD);
  const normalFutureDenied = await denied(() => getDoc(doc(db, 'posts', postPath.split('/')[1])));
  const normalStatsDenied = await denied(() => updateDoc(doc(db, 'posts', postPath.split('/')[1]), { postViews: 1 }));
  const publicationReadDenied = await denied(() => getDoc(doc(db, 'publicationRequests', `phase7e-${suffix}`)));
  const publicationWriteDenied = await denied(() => setDoc(doc(db, 'publicationRequests', `phase7e-${suffix}`), { state: 'queued' }));

  const result = { status: unauthFutureDenied && normalFutureDenied && normalStatsDenied && publicationReadDenied && publicationWriteDenied ? 'PASS' : 'FAIL', unauthFutureDenied, normalFutureDenied, normalStatsDenied, publicationReadDenied, publicationWriteDenied };
  console.log(JSON.stringify(result));
  await Promise.all(getApps().map(deleteApp));
  process.exitCode = result.status === 'PASS' ? 0 : 1;
}

main().catch(async (error) => { console.error(JSON.stringify({ status: 'FAIL', message: String(error) })); await Promise.all(getApps().map(deleteApp)); process.exitCode = 1; });
