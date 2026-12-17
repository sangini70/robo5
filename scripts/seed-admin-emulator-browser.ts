const projectId = 'robo5-admin-emulator';
const databaseId = 'robo5-admin-emulator';
const authUrl = 'http://127.0.0.1:39299';
const firestoreUrl = 'http://127.0.0.1:38180';
const email = process.env.EMULATOR_ADMIN_EMAIL;
const password = process.env.EMULATOR_ADMIN_PASSWORD;

if (!email || !password) {
  throw new Error('Set EMULATOR_ADMIN_EMAIL and EMULATOR_ADMIN_PASSWORD for this session only.');
}

async function request(url: string, init: RequestInit = {}) {
  const response = await fetch(url, init);
  const body = await response.text();
  if (!response.ok) throw new Error(`${response.status}: ${body}`);
  return body ? JSON.parse(body) : null;
}

async function signInOrCreateUser() {
  try {
    return await request(
      `${authUrl}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
  } catch {
    return request(
      `${authUrl}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password, returnSecureToken: true }),
      },
    );
  }
}

async function main() {
const authUser = await signInOrCreateUser();

const documentUrl = `${firestoreUrl}/v1/projects/${projectId}/databases/${databaseId}/documents`;
const seedPostId = 'browser-seed-post';
const seedSlug = 'browser-seed-draft';
const seedSlugKey = encodeURIComponent(seedSlug.trim().toLowerCase());
const fields = (value: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(value).map(([key, fieldValue]) => [key, { stringValue: fieldValue }]));

await request(`${documentUrl}/users/${authUser.localId}`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
  body: JSON.stringify({
    fields: {
      email: { stringValue: email },
      role: { stringValue: 'admin' },
      createdAt: { timestampValue: new Date().toISOString() },
    },
  }),
});

await request(`${documentUrl}/posts/browser-seed-post`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
  body: JSON.stringify({
    fields: {
      ...fields({
        title: 'Browser seed draft',
        slug: seedSlug,
        content: 'Synthetic browser test content',
        status: 'draft',
        authorId: authUser.localId,
      }),
      createdAt: { timestampValue: new Date().toISOString() },
      updatedAt: { timestampValue: new Date().toISOString() },
    },
  }),
});

await request(`${documentUrl}/slugLocks/${seedSlugKey}`, {
  method: 'PATCH',
  headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
  body: JSON.stringify({
    fields: {
      slug: { stringValue: seedSlug },
      slugKey: { stringValue: seedSlugKey },
      postId: { stringValue: seedPostId },
      updatedAt: { timestampValue: new Date().toISOString() },
    },
  }),
});

console.log(JSON.stringify({
  projectId,
  databaseId,
  seededPostId: seedPostId,
  seededSlugKey: seedSlugKey,
}));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
