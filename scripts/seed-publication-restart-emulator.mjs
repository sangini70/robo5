const auth = await fetch('http://127.0.0.1:39299/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-api-key', {
  method: 'POST', headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ email: 'emulator-admin@example.test', password: 'not-a-production-secret', returnSecureToken: true }),
}).then((response) => response.json());
const headers = { Authorization: `Bearer ${auth.idToken}`, 'Content-Type': 'application/json' };
const save = await fetch('http://127.0.0.1:3000/api/admin/posts', {
  method: 'POST', headers,
  body: JSON.stringify({ title: 'Phase 5F restart persistence', content: 'synthetic', slug: `phase5f-restart-${Date.now()}`, status: 'published', publishDate: null, category: 'test', tags: ['phase5f'], language: 'ko', authorId: 'emulator-admin-uid' }),
});
const payload = await save.json();
if (!save.ok) throw new Error(JSON.stringify(payload));
const read = await fetch(`http://127.0.0.1:3000/api/admin/posts?id=${encodeURIComponent(payload.docId)}`, { headers }).then((response) => response.json());
console.log(JSON.stringify({ postId: payload.docId, publicationRecord: read.publicationRecord }));
