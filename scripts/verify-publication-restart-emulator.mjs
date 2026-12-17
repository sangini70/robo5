import assert from 'node:assert/strict';

const postId = process.argv[2];
assert.ok(postId, 'post id is required');
const auth = await fetch('http://127.0.0.1:39299/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'emulator-admin@example.test', password: 'not-a-production-secret', returnSecureToken: true }),
}).then((response) => response.json());
const headers = { Authorization: `Bearer ${auth.idToken}` };
const read = await fetch(`http://127.0.0.1:3000/api/admin/posts?id=${encodeURIComponent(postId)}`, { headers });
const payload = await read.json();
assert.equal(read.status, 200);
assert.equal(payload.publicationRecord?.postId, postId);
assert.equal(payload.publicationRecord?.state, 'requested');
const deleted = await fetch(`http://127.0.0.1:3000/api/admin/posts?id=${encodeURIComponent(postId)}`, { method: 'DELETE', headers });
assert.equal(deleted.status, 200);
console.log(JSON.stringify({ status: 'PASS', restartPersistence: true, postId, state: payload.publicationRecord.state, cleaned: true }));
