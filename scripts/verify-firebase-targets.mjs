import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const readJson = (relativePath) => JSON.parse(fs.readFileSync(path.join(root, relativePath), 'utf8'));
const readText = (relativePath) => fs.readFileSync(path.join(root, relativePath), 'utf8');

const expected = {
  hostingProjectId: 'robo5-public-hosting',
  emulatorProjectId: 'robo5-admin-emulator',
  emulatorDatabaseId: 'robo5-admin-emulator',
};

const applet = readJson('firebase-applet-config.json');
const emulator = readJson('firebase.emulator.json');
const firebaserc = readJson('.firebaserc');
const workflow = readText('.github/workflows/publish-json.yml');
const runtime = readText('src/lib/firebase-runtime.ts');

export function evaluateFirebaseTargets({ applet, emulator, firebaserc, workflow, runtime, expectedTargets = expected }) {
  const checks = [
    ['applet project is explicit', typeof applet?.projectId === 'string' && applet.projectId.length > 0],
    ['applet database is explicit', typeof applet?.firestoreDatabaseId === 'string' && applet.firestoreDatabaseId.length > 0],
    ['workflow hosting project is allowlisted', workflow?.includes(`projectId: ${expectedTargets.hostingProjectId}`)],
    ['workflow does not deploy emulator project', !workflow?.includes(`projectId: ${expectedTargets.emulatorProjectId}`)],
    ['emulator project is allowlisted', runtime?.includes(`ADMIN_WRITER_EMULATOR_PROJECT_ID = '${expectedTargets.emulatorProjectId}'`)],
    ['emulator database is allowlisted', runtime?.includes(`ADMIN_WRITER_EMULATOR_DATABASE_ID = '${expectedTargets.emulatorDatabaseId}'`)],
    ['emulator config has matching project endpoints', emulator?.emulators?.auth?.port === 39299 && emulator?.emulators?.firestore?.port === 38180],
    ['CLI default is reported separately', typeof firebaserc?.projects?.default === 'string' && firebaserc.projects.default.length > 0],
  ];
  return {
    checks,
    failedChecks: checks.filter(([, ok]) => !ok).map(([name]) => name),
  };
}

const { failedChecks } = evaluateFirebaseTargets({ applet, emulator, firebaserc, workflow, runtime });

const result = {
  status: failedChecks.length === 0 ? 'PASS' : 'FAIL',
  appletProjectId: applet.projectId,
  appletDatabaseId: applet.firestoreDatabaseId,
  hostingProjectId: expected.hostingProjectId,
  emulatorProjectId: expected.emulatorProjectId,
  emulatorDatabaseId: expected.emulatorDatabaseId,
  firebaseCliDefaultProject: firebaserc.projects?.default ?? null,
  failedChecks,
};

console.log(JSON.stringify(result));
if (failedChecks.length > 0) process.exitCode = 1;
