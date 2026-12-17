import { initializeApp, getApps, getApp } from 'firebase/app';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

export const ADMIN_WRITER_EMULATOR_PROJECT_ID = 'robo5-admin-emulator';
export const ADMIN_WRITER_EMULATOR_DATABASE_ID = 'robo5-admin-emulator';
export const ADMIN_WRITER_EMULATOR_AUTH_URL = 'http://127.0.0.1:39299';
export const ADMIN_WRITER_EMULATOR_FIRESTORE_HOST = '127.0.0.1';
export const ADMIN_WRITER_EMULATOR_FIRESTORE_PORT = 38180;

export const isAdminWriterEmulatorMode =
  process.env.NEXT_PUBLIC_FIREBASE_EMULATOR === 'true' &&
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === ADMIN_WRITER_EMULATOR_PROJECT_ID &&
  process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID === ADMIN_WRITER_EMULATOR_DATABASE_ID;

const runtimeConfig = isAdminWriterEmulatorMode
  ? {
      ...firebaseConfig,
      projectId: ADMIN_WRITER_EMULATOR_PROJECT_ID,
      authDomain: `${ADMIN_WRITER_EMULATOR_PROJECT_ID}.firebaseapp.com`,
      firestoreDatabaseId: ADMIN_WRITER_EMULATOR_DATABASE_ID,
    }
  : firebaseConfig;

const app = !getApps().length ? initializeApp(runtimeConfig) : getApp();
export const auth = getAuth(app);
export const db = getFirestore(app, runtimeConfig.firestoreDatabaseId);

if (isAdminWriterEmulatorMode && typeof window !== 'undefined') {
  connectAuthEmulator(auth, ADMIN_WRITER_EMULATOR_AUTH_URL, { disableWarnings: true });
  connectFirestoreEmulator(db, ADMIN_WRITER_EMULATOR_FIRESTORE_HOST, ADMIN_WRITER_EMULATOR_FIRESTORE_PORT);
}
