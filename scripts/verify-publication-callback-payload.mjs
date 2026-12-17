import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const root = await fs.mkdtemp(path.join(os.tmpdir(), 'robo5-callback-payload-'));
const requestsFile = path.join(root, 'requests.json');
const manifestFile = path.join(root, 'manifest.json');
const outputFile = path.join(root, 'callbacks.json');
await fs.writeFile(requestsFile, JSON.stringify([{
  requestKey: 'post-1:2026-12-14T00:00:00.000Z', postId: 'post-1',
  postVersion: '2026-12-14T00:00:00.000Z', attemptId: 'attempt-1',
  state: 'processing', publishDate: null,
}]));
await fs.writeFile(manifestFile, JSON.stringify({ postsById: { 'post-1': '2026-12-14T00:00:00.000Z' } }));

process.env.PUBLICATION_REQUESTS_FILE = requestsFile;
process.env.PUBLICATION_ARTIFACT_MANIFEST_FILE = manifestFile;
process.env.PUBLICATION_CALLBACK_PAYLOAD_FILE = outputFile;
process.env.GITHUB_RUN_ID = 'run-test-1';
await import('./generate-publication-callback-payload.mjs');

const payloads = JSON.parse(await fs.readFile(outputFile, 'utf8'));
assert.equal(payloads.length, 1);
assert.equal(payloads[0].artifactVersion, payloads[0].postVersion);
assert.equal(payloads[0].workflowRunId, 'run-test-1');
assert.ok(payloads[0].callbackId);
await fs.rm(root, { recursive: true, force: true });
console.log(JSON.stringify({ status: 'PASS', callbacks: payloads.length, versionBound: true }));
