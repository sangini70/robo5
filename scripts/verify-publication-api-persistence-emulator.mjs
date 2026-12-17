import assert from 'node:assert/strict';

const authBase = 'http://127.0.0.1:39299/identitytoolkit.googleapis.com/v1';
const apiBase = 'http://127.0.0.1:3000';
const email = 'emulator-admin@example.test';
const password = 'not-a-production-secret';
const suffix = Date.now();
const postIds = [];

async function jsonFetch(url, init = {}) {
  const response = await fetch(url, { ...init, signal: AbortSignal.timeout(120000) });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  return { response, body };
}
const login = await jsonFetch(`${authBase}/accounts:signInWithPassword?key=demo-api-key`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email, password, returnSecureToken: true }),
});
assert.equal(login.response.status, 200, `admin login failed: ${login.response.status}`);
const token = login.body.idToken;
const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

try {
  const immediate = await jsonFetch(`${apiBase}/api/admin/posts`, {
    method: 'POST', headers,
    body: JSON.stringify({
      title: 'Phase 5F API immediate', content: 'synthetic',
      slug: `phase5f-api-${suffix}`, status: 'published', publishDate: null,
      category: 'test', tags: ['phase5f'], language: 'ko', authorId: 'emulator-admin-uid',
    }),
  });
  assert.equal(immediate.response.status, 200, `immediate save failed: ${immediate.response.status}`);
  postIds.push(immediate.body.docId);
  assert.equal(immediate.body.publicationState, 'requested');
  assert.equal(immediate.body.publicationRecord?.state, 'requested');

  const immediateRead = await jsonFetch(`${apiBase}/api/admin/posts?id=${encodeURIComponent(postIds[0])}`, { headers });
  assert.equal(immediateRead.response.status, 200);
  assert.equal(immediateRead.body.publicationRecord?.state, 'requested');

  const future = new Date(Date.now() + 60 * 60 * 1000).toISOString();
  const scheduled = await jsonFetch(`${apiBase}/api/admin/posts`, {
    method: 'POST', headers,
    body: JSON.stringify({
      title: 'Phase 5F API scheduled', content: 'synthetic',
      slug: `phase5f-scheduled-${suffix}`, status: 'published', publishDate: future,
      category: 'test', tags: ['phase5f'], language: 'ko', authorId: 'emulator-admin-uid',
    }),
  });
  assert.equal(scheduled.response.status, 200, `scheduled save failed: ${scheduled.response.status}`);
  postIds.push(scheduled.body.docId);
  assert.equal(scheduled.body.publicationState, 'scheduled');
  assert.equal(scheduled.body.publicationRecord?.state, 'scheduled');

  const cancelled = await jsonFetch(`${apiBase}/api/admin/posts`, {
    method: 'POST', headers,
    body: JSON.stringify({
      id: postIds[1], title: 'Phase 5F API scheduled', content: 'synthetic',
      slug: `phase5f-scheduled-${suffix}`, status: 'draft', publishDate: null,
      category: 'test', tags: ['phase5f'], language: 'ko', authorId: 'emulator-admin-uid',
    }),
  });
  assert.equal(cancelled.response.status, 200, `cancel save failed: ${cancelled.response.status}`);
  assert.equal(cancelled.body.publicationState, 'saved');

  console.log(JSON.stringify({
    status: 'PASS',
    immediate: immediate.body.publicationRecord?.state,
    scheduled: scheduled.body.publicationRecord?.state,
    cancelled: cancelled.body.publicationState,
    syntheticPosts: postIds.length,
  }));
} finally {
  for (const id of postIds) {
    await jsonFetch(`${apiBase}/api/admin/posts?id=${encodeURIComponent(id)}`, { headers });
    await jsonFetch(`${apiBase}/api/admin/posts?id=${encodeURIComponent(id)}`, { method: 'DELETE', headers });
  }
}
