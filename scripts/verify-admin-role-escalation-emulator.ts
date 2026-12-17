import { deleteApp, initializeApp } from 'firebase/app';
import {
  connectAuthEmulator,
  createUserWithEmailAndPassword,
  getAuth,
} from 'firebase/auth';
import {
  connectFirestoreEmulator,
  doc,
  getFirestore,
  updateDoc,
} from 'firebase/firestore';

const PROJECT_ID = 'robo5-admin-emulator';
const DATABASE_ID = 'robo5-admin-emulator';
const AUTH_EMULATOR = process.env.ROBO5_AUTH_EMULATOR_URL ?? 'http://127.0.0.1:39299';
const FIRESTORE_HOST = '127.0.0.1';
const FIRESTORE_PORT = Number(process.env.ROBO5_FIRESTORE_EMULATOR_PORT ?? 38180);
const PASSWORD = 'not-a-production-secret';

async function seedUser(uid: string, email: string) {
  const response = await fetch(
    `http://${FIRESTORE_HOST}:${FIRESTORE_PORT}/v1/projects/${PROJECT_ID}/databases/${DATABASE_ID}/documents/users/${uid}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
      body: JSON.stringify({
        fields: {
          email: { stringValue: email },
          role: { stringValue: 'user' },
          createdAt: { timestampValue: new Date().toISOString() },
        },
      }),
    },
  );
  if (!response.ok) throw new Error(`Failed to seed emulator user: ${response.status}`);
}

async function main() {
  const app = initializeApp({
    apiKey: 'demo-api-key',
    authDomain: `${PROJECT_ID}.firebaseapp.com`,
    projectId: PROJECT_ID,
  });
  const auth = getAuth(app);
  const db = getFirestore(app, DATABASE_ID);
  connectAuthEmulator(auth, AUTH_EMULATOR, { disableWarnings: true });
  connectFirestoreEmulator(db, FIRESTORE_HOST, FIRESTORE_PORT);

  const email = `role-test-${Date.now()}@example.test`;
  const credential = await createUserWithEmailAndPassword(auth, email, PASSWORD);
  await seedUser(credential.user.uid, email);

  let denied = false;
  try {
    await updateDoc(doc(db, 'users', credential.user.uid), { role: 'admin' });
  } catch (error: any) {
    denied = error?.code === 'permission-denied';
  }

  console.log(JSON.stringify({
    status: denied ? 'PASS' : 'FAIL',
    normalUserRoleEscalationDenied: denied,
    project: PROJECT_ID,
    database: DATABASE_ID,
  }));
  process.exitCode = denied ? 0 : 1;
  await deleteApp(app);
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
