import assert from 'node:assert/strict';
import { evaluateFirebaseTargets } from './verify-firebase-targets.mjs';

const base = {
  applet: { projectId: 'gen-lang-client-0776731285', firestoreDatabaseId: 'ai-studio-47c6df65-fcdc-4eff-8126-9c9a74ea796a' },
  emulator: { emulators: { auth: { port: 39299 }, firestore: { port: 38180 } } },
  firebaserc: { projects: { default: 'gen-lang-client-0776731285' } },
  workflow: 'projectId: robo5-public-hosting',
  runtime: "ADMIN_WRITER_EMULATOR_PROJECT_ID = 'robo5-admin-emulator'\nADMIN_WRITER_EMULATOR_DATABASE_ID = 'robo5-admin-emulator'",
};

assert.deepEqual(evaluateFirebaseTargets(base).failedChecks, []);
assert.ok(evaluateFirebaseTargets({ ...base, applet: { ...base.applet, firestoreDatabaseId: '' } }).failedChecks.includes('applet database is explicit'));
assert.ok(evaluateFirebaseTargets({ ...base, workflow: 'projectId: wrong-project' }).failedChecks.includes('workflow hosting project is allowlisted'));
assert.ok(evaluateFirebaseTargets({ ...base, emulator: { emulators: { auth: { port: 39299 }, firestore: { port: 9999 } } } }).failedChecks.includes('emulator config has matching project endpoints'));
assert.ok(evaluateFirebaseTargets({ ...base, runtime: "ADMIN_WRITER_EMULATOR_PROJECT_ID = 'production'" }).failedChecks.includes('emulator project is allowlisted'));

console.log('FIREBASE TARGET FIXTURE PASS');
