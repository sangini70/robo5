import firebaseConfig from '../../firebase-applet-config.json';
import { getFirestoreServerAccessToken } from './server-google-auth';

const FIRESTORE_BASE_URL = 'https://firestore.googleapis.com/v1';
const IDENTITY_TOOLKIT_BASE_URL = 'https://identitytoolkit.googleapis.com/v1';
const FIRESTORE_EMULATOR_BASE_URL = 'http://127.0.0.1:38180/v1';
const IDENTITY_TOOLKIT_EMULATOR_BASE_URL = 'http://127.0.0.1:39299/identitytoolkit.googleapis.com/v1';
type FirebaseUser = { uid: string; email: string; emailVerified: boolean };

function authError(status: 401 | 403, message: string) {
  return Object.assign(new Error(message), { status });
}

function isAdminApiEmulatorMode() {
  return process.env.ROBO5_EMULATOR_MODE === 'true'
    && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'robo5-admin-emulator'
    && process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID === 'robo5-admin-emulator';
}

function getIdentityToolkitBaseUrl() {
  return isAdminApiEmulatorMode() ? IDENTITY_TOOLKIT_EMULATOR_BASE_URL : IDENTITY_TOOLKIT_BASE_URL;
}

function getFirestoreBaseUrl() {
  return isAdminApiEmulatorMode() ? FIRESTORE_EMULATOR_BASE_URL : FIRESTORE_BASE_URL;
}

function getBearerToken(request: Request) {
  const authorization = request.headers.get('authorization') || '';
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match?.[1]) throw authError(401, 'Authentication is required.');
  return match[1].trim();
}

async function verifyFirebaseIdToken(idToken: string): Promise<FirebaseUser> {
  const response = await fetch(
    `${getIdentityToolkitBaseUrl()}/accounts:lookup?key=${encodeURIComponent(isAdminApiEmulatorMode() ? 'demo-api-key' : firebaseConfig.apiKey)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ idToken }) }
  );
  if (!response.ok) throw authError(401, 'Invalid or expired authentication token.');
  const payload = await response.json();
  const user = Array.isArray(payload?.users) ? payload.users[0] : null;
  if (!user?.localId) throw authError(401, 'Invalid authentication token.');
  return {
    uid: String(user.localId),
    email: typeof user.email === 'string' ? user.email.toLowerCase() : '',
    emailVerified: user.emailVerified === true,
  };
}

async function getFirestoreAccessToken() {
  if (isAdminApiEmulatorMode()) return 'owner';
  return getFirestoreServerAccessToken();
}

async function isRoleAdmin(user: FirebaseUser) {
  const projectId = isAdminApiEmulatorMode()
    ? 'robo5-admin-emulator'
    : firebaseConfig.projectId || process.env.FIREBASE_PROJECT_ID;
  const databaseId = isAdminApiEmulatorMode()
    ? 'robo5-admin-emulator'
    : firebaseConfig.firestoreDatabaseId || '(default)';
  if (!projectId) throw new Error('FIREBASE_PROJECT_ID is required.');
  const token = await getFirestoreAccessToken();
  const response = await fetch(`${getFirestoreBaseUrl()}/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/users/${encodeURIComponent(user.uid)}`, { headers: { Authorization: `Bearer ${token}` } });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error('Unable to verify administrator role.');
  const document = await response.json();
  return document?.fields?.role?.stringValue === 'admin';
}

export async function requireAdminRequest(request: Request) {
  const user = await verifyFirebaseIdToken(getBearerToken(request));
  if (await isRoleAdmin(user)) return;
  throw authError(403, 'Administrator permission is required.');
}

export function getAuthErrorStatus(error: unknown) {
  const status = (error as { status?: unknown })?.status;
  return status === 401 || status === 403 ? status : 500;
}
