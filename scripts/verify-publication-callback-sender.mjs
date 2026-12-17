import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { sendPublicationCallbacks } from './send-publication-callbacks.mjs';

const received = [];
const server = http.createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', () => {
    received.push({ headers: request.headers, body: JSON.parse(body) });
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{"success":true}');
  });
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const port = server.address().port;
const payloadFile = path.join(await fs.mkdtemp(path.join(os.tmpdir(), 'robo5-callback-sender-')), 'payloads.json');
const payload = {
  requestKey: 'synthetic-post:version-1', postId: 'synthetic-post', postVersion: 'version-1',
  attemptId: 'synthetic-post:version-1:1', workflowRunId: 'run-1', callbackId: 'callback-1',
  buildStatus: 'success', deploymentStatus: 'success', artifactVersion: 'version-1',
  sentAt: new Date().toISOString(),
};
await fs.writeFile(payloadFile, JSON.stringify([payload]), 'utf8');
try {
  const result = await sendPublicationCallbacks({
    callbackUrl: `http://127.0.0.1:${port}/callback`,
    secret: 'synthetic-callback-secret',
    payloadFile,
  });
  assert.equal(result.sent, 1);
  assert.equal(received.length, 1);
  assert.match(received[0].headers['x-robo5-publication-signature'], /^sha256=[a-f0-9]{64}$/);
  assert.equal(received[0].headers['x-serverless-authorization'], undefined);
  assert.equal(received[0].body.artifactVersion, payload.postVersion);

  received.length = 0;
  await sendPublicationCallbacks({
    callbackUrl: `http://127.0.0.1:${port}/callback`,
    secret: 'synthetic-callback-secret',
    payloadFile,
    idToken: 'synthetic-id-token',
    requireIdToken: true,
  });
  assert.equal(received[0].headers['x-serverless-authorization'], 'Bearer synthetic-id-token');

  await assert.rejects(
    sendPublicationCallbacks({
      callbackUrl: `http://127.0.0.1:${port}/callback`,
      secret: 'synthetic-callback-secret',
      payloadFile,
      requireIdToken: true,
    }),
    /ID token is required/,
  );
  console.log(JSON.stringify({ status: 'PASS', signed: true, idTokenHeader: true, missingTokenBlocked: true }));
} finally {
  await fs.rm(path.dirname(payloadFile), { recursive: true, force: true });
  await new Promise((resolve) => server.close(resolve));
}
