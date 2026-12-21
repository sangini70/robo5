import { getRestoreSlugLockKey } from '../src/lib/firestore-restore-transaction';

const projectId = 'robo5-admin-emulator';
const databaseId = 'robo5-admin-emulator';
const authEmulatorUrl = 'http://127.0.0.1:39299';
const firestoreBaseUrl = 'http://127.0.0.1:38180/v1';
const apiKey = 'demo-api-key';
const suffix = Date.now().toString();
const email = `admin-service-${suffix}@example.test`;
const password = 'emulator-only-password';
const ownSlug = `admin-service-${suffix}-own`;

async function readJson(response: Response) {
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

async function firestoreRequest(path: string, init: RequestInit = {}) {
  return fetch(
    `${firestoreBaseUrl}/projects/${projectId}/databases/${databaseId}/documents/${path}`,
    {
      ...init,
      headers: {
        Authorization: 'Bearer owner',
        'Content-Type': 'application/json',
        ...(init.headers || {}),
      },
    },
  );
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

async function main() {
  for (const url of [authEmulatorUrl, firestoreBaseUrl]) {
    assert(new URL(url).hostname === '127.0.0.1', 'Emulator endpoint must be loopback-only.');
  }

  assert(process.env.NODE_ENV !== 'production', 'Run this Emulator-only harness outside production mode.');
  process.env.ROBO5_EMULATOR_MODE = 'true';
  process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID = projectId;
  process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID = databaseId;
  process.env.FIREBASE_PROJECT_ID = projectId;
  process.env.FIREBASE_DATABASE_ID = databaseId;
  process.env.ROBO5_AUTH_MODE = 'adc';
  process.env.ROBO5_PUBLICATION_MODE = 'mock';
  process.env.ROBO5_ADMIN_SERVICE = 'true';
  delete process.env.GITHUB_TOKEN;

  const { POST, GET } = await import('../app/api/admin/posts/route');
  const { POST: callbackPost } = await import('../app/api/admin/publication-callback/route');
  const { isAdminServiceRuntime, shouldLoadAdSense } = await import('../src/lib/admin-service-runtime');
  const adsSuppressed = !shouldLoadAdSense('production', true);
  assert(isAdminServiceRuntime() && adsSuppressed, 'Admin-service runtime must suppress AdSense.');

  const authResponse = await fetch(
    `${authEmulatorUrl}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  );
  const authResult = await readJson(authResponse);
  assert(authResponse.ok && typeof authResult?.idToken === 'string', 'Emulator admin sign-in failed.');
  assert(typeof authResult?.localId === 'string', 'Emulator UID missing.');

  const userSeed = await firestoreRequest(`users/${authResult.localId}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: { email: { stringValue: email }, role: { stringValue: 'admin' } } }),
  });
  assert(userSeed.ok, 'Could not seed the Emulator-only admin role.');

  const authHeaders = {
    Authorization: `Bearer ${authResult.idToken}`,
    'Content-Type': 'application/json',
  };
  const postPayload = (title: string, slug: string, status: 'draft' | 'published') => ({
    title,
    slug,
    content: 'Synthetic isolated admin-service test post.',
    status,
    publishDate: null,
    category: 'Emulator',
    tags: ['synthetic'],
    description: 'Synthetic test only.',
  });
  const postRequest = (body: Record<string, unknown>) => new Request('http://localhost/api/admin/posts', {
    method: 'POST',
    headers: authHeaders,
    body: JSON.stringify(body),
  });

  const createResponse = await POST(postRequest(postPayload('Synthetic draft', ownSlug, 'draft')));
  const created = await readJson(createResponse);
  assert(createResponse.status === 200 && created?.success && created?.saved, 'Draft create failed.');
  const postId = String(created.docId || '');
  assert(postId.length > 0, 'Server-generated post ID missing.');

  const slugResponse = await GET(new Request(`http://localhost/api/admin/posts?slug=${encodeURIComponent(ownSlug)}`, {
    headers: authHeaders,
  }));
  const slugMatches = await readJson(slugResponse);
  assert(slugResponse.ok && Array.isArray(slugMatches), 'Slug lookup failed.');
  const ownSlugWouldConflict = slugMatches.some((post: any) => post.slug === ownSlug && post.id !== postId);
  assert(!ownSlugWouldConflict && slugMatches.some((post: any) => post.id === postId), 'Own slug was not excluded.');

  const updateResponse = await POST(postRequest({
    ...postPayload('Synthetic edited draft', ownSlug, 'draft'),
    id: postId,
  }));
  const updated = await readJson(updateResponse);
  assert(updateResponse.status === 200 && updated?.success && updated.docId === postId, 'Existing post update failed.');

  const duplicateResponse = await POST(postRequest(postPayload('Synthetic duplicate', ownSlug, 'draft')));
  assert(duplicateResponse.status === 409, 'A real slug collision was not rejected.');

  const publishResponse = await POST(postRequest({
    ...postPayload('Synthetic edited draft', ownSlug, 'published'),
    id: postId,
  }));
  const published = await readJson(publishResponse);
  assert(publishResponse.status === 200 && published?.success, 'Public status transition failed.');

  const draftResponse = await POST(postRequest({
    ...postPayload('Synthetic edited draft', ownSlug, 'draft'),
    id: postId,
  }));
  const drafted = await readJson(draftResponse);
  assert(draftResponse.status === 200 && drafted?.success, 'Private status transition failed.');

  const finalResponse = await GET(new Request(`http://localhost/api/admin/posts?id=${encodeURIComponent(postId)}`, {
    headers: authHeaders,
  }));
  const finalPost = await readJson(finalResponse);
  assert(finalResponse.ok && finalPost?.id === postId, 'Final single-post read failed.');
  assert(finalPost.status === 'draft' && finalPost.slug === ownSlug, 'Status transition changed visibility or URL slug.');

  const lockId = getRestoreSlugLockKey(ownSlug);
  const lockResponse = await firestoreRequest(`slugLocks/${encodeURIComponent(lockId)}`);
  const lock = await readJson(lockResponse);
  assert(lockResponse.ok && lock?.fields?.postId?.stringValue === postId, 'SlugLock owner mismatch.');

  const callbackResponse = await callbackPost(new Request('http://localhost/api/admin/publication-callback', {
    method: 'POST',
    body: '{}',
  }));
  assert(callbackResponse.status === 404, 'Callback route must be disabled on the admin-only service.');

  process.env.ROBO5_ADMIN_SERVICE = 'false';
  assert(shouldLoadAdSense('production', false), 'AdSense should remain enabled for the public production service.');

  console.log(JSON.stringify({
    status: 'PASS',
    emulatorProject: projectId,
    emulatorDatabase: databaseId,
    testPostId: postId,
    testSlug: ownSlug,
    adminCreate: 'PASS',
    existingPostUpdate: 'PASS',
    ownSlugExcluded: 'PASS',
    conflictingSlugRejected: 'PASS',
    publicPrivateTransitions: 'PASS',
    slugAndUrlPreserved: 'PASS',
    slugLockPreserved: 'PASS',
    callbackDisabledOnAdminService: 'PASS',
    adminAdSenseSuppressedPublicAdSenseRetained: 'PASS',
    publicationMode: 'mock',
    externalWorkflowCalls: 0,
  }));
}

main().catch((error) => {
  console.error(JSON.stringify({ status: 'FAIL', message: error instanceof Error ? error.message : String(error) }));
  process.exitCode = 1;
});
