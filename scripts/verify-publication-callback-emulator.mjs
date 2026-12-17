import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createPublicationRecordIfAbsent } from '../src/lib/admin-publication-store.ts';

const suffix = Date.now();
const postId = `phase5g-callback-${suffix}`;
const postVersion = `2026-12-14T12:00:00.000Z`;
const requestKey = `${postId}:${postVersion}`;
const attemptId = `${requestKey}:1`;
const config = { projectId: 'robo5-admin-emulator', databaseId: 'robo5-admin-emulator', token: 'owner', baseUrl: 'http://127.0.0.1:38180/v1' };
const secret = 'phase5f-test-secret';

const record = {
  postId, requestKey, postVersion, requestedAt: new Date().toISOString(), publishDate: null,
  state: 'requested', attempt: 1, attemptId, buildStatus: 'pending', deploymentStatus: 'pending',
};
await createPublicationRecordIfAbsent(config, record);
await fetch(`${config.baseUrl}/projects/${config.projectId}/databases/${config.databaseId}/documents/posts/${postId}`, {
  method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' },
  body: JSON.stringify({ fields: {
    title: { stringValue: 'Phase 5G callback synthetic' },
    slug: { stringValue: `phase5g-callback-${suffix}` },
    content: { stringValue: 'synthetic' },
    status: { stringValue: 'published' },
    authorId: { stringValue: 'emulator-admin' },
    createdAt: { timestampValue: postVersion },
    updatedAt: { timestampValue: postVersion },
  } }),
});

function sign(raw) { return createHmac('sha256', secret).update(raw).digest('hex'); }
function callbackPayload(callbackId = `callback-${suffix}`, artifactVersion = postVersion) {
  return {
    requestKey, postId, postVersion, attemptId, workflowRunId: `run-${suffix}`, callbackId,
    buildStatus: 'success', deploymentStatus: 'success', artifactVersion,
    sentAt: new Date().toISOString(),
  };
}
async function post(payload, signature = true) {
  const raw = JSON.stringify(payload);
  return fetch('http://127.0.0.1:3000/api/admin/publication-callback', {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-robo5-publication-signature': signature ? `sha256=${sign(raw)}` : 'invalid' }, body: raw,
  }).then(async (response) => ({ status: response.status, body: await response.json() }));
}
try {
  const accepted = await post(callbackPayload());
  assert.equal(accepted.status, 200);
  assert.equal(accepted.body.state, 'published');

  const duplicate = await post(callbackPayload());
  assert.equal(duplicate.status, 200);
  assert.equal(duplicate.body.duplicate, true);

  const forged = await post(callbackPayload('forged'), false);
  assert.equal(forged.status, 401);

  const stale = await post(callbackPayload('stale', 'old-version'));
  assert.equal(stale.status, 409);

  console.log(JSON.stringify({ status: 'PASS', accepted: true, duplicateIgnored: true, forgedDenied: true, staleVersionDenied: true }));
} finally {
  const id = encodeURIComponent(requestKey).replace(/%3A/gi, ':');
  await fetch(`${config.baseUrl}/projects/${config.projectId}/databases/${config.databaseId}/documents/publicationRequests/${id}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
  await fetch(`${config.baseUrl}/projects/${config.projectId}/databases/${config.databaseId}/documents/posts/${postId}`, { method: 'DELETE', headers: { Authorization: 'Bearer owner' } });
}
