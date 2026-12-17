import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';

const outputFile = String(process.env.PUBLICATION_CALLBACK_PAYLOAD_FILE || '').trim();
const requestsFile = String(process.env.PUBLICATION_REQUESTS_FILE || '').trim();
const manifestFile = String(process.env.PUBLICATION_ARTIFACT_MANIFEST_FILE || '').trim();
const projectId = String(process.env.FIREBASE_PROJECT_ID || '').trim();
const databaseId = String(process.env.FIREBASE_DATABASE_ID || '(default)').trim();
const clientEmail = String(process.env.FIREBASE_CLIENT_EMAIL || '').trim();
const privateKey = String(process.env.FIREBASE_PRIVATE_KEY || '').replace(/\\n/g, '\n');
const workflowRunId = String(process.env.GITHUB_RUN_ID || '').trim();

if (!outputFile || !manifestFile || !workflowRunId) throw new Error('Callback output, artifact manifest, and workflow run ID are required.');

function base64Url(value) {
  return Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

async function getAccessToken() {
  if (!clientEmail || !privateKey || !projectId) throw new Error('Firestore service account configuration is incomplete.');
  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(JSON.stringify({
    iss: clientEmail,
    scope: 'https://www.googleapis.com/auth/datastore',
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = `${unsigned}.${signer.sign(privateKey, 'base64url')}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }),
  });
  const payload = await response.json();
  if (!response.ok || typeof payload.access_token !== 'string') throw new Error('Firestore access token was not returned.');
  return payload.access_token;
}

function decodeValue(value) {
  if (value?.stringValue !== undefined) return value.stringValue;
  if (value?.timestampValue !== undefined) return value.timestampValue;
  if (value?.integerValue !== undefined) return Number(value.integerValue);
  return null;
}

function decodeDocument(document) {
  const result = {};
  for (const [key, value] of Object.entries(document?.fields || {})) result[key] = decodeValue(value);
  return result;
}

async function readRequests() {
  if (requestsFile) return JSON.parse(await fs.readFile(path.resolve(requestsFile), 'utf8'));
  const token = await getAccessToken();
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(projectId)}/databases/${encodeURIComponent(databaseId)}/documents/publicationRequests?pageSize=1000`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${token}` } });
  const payload = await response.json();
  if (!response.ok) throw new Error(`Failed to read publication requests (${response.status}).`);
  return (payload.documents || []).map(decodeDocument);
}

const manifest = JSON.parse(await fs.readFile(path.resolve(manifestFile), 'utf8'));
const requests = await readRequests();
const now = Date.now();
const payloads = [];
for (const record of requests) {
  const state = String(record.state || '');
  const dueScheduled = state === 'scheduled' && record.publishDate && new Date(record.publishDate).getTime() <= now;
  if (!['requested', 'processing'].includes(state) && !dueScheduled) continue;
  const postVersion = String(record.postVersion || '');
  const artifactVersion = manifest.postsById?.[String(record.postId || '')];
  if (!record.postId || !record.requestKey || !postVersion || !record.attemptId) {
    throw new Error('Publication request is missing required version fields.');
  }
  if (artifactVersion !== postVersion) {
    throw new Error(`Published artifact does not contain the requested post version: ${record.postId}.`);
  }
  const attemptId = String(record.attemptId);
  payloads.push({
    requestKey: String(record.requestKey),
    postId: String(record.postId),
    postVersion,
    attemptId,
    workflowRunId,
    artifactVersion,
    callbackId: crypto.createHash('sha256').update(`${workflowRunId}:${attemptId}`).digest('hex'),
    buildStatus: 'success',
    deploymentStatus: 'success',
    sentAt: new Date().toISOString(),
  });
}

await fs.mkdir(path.dirname(path.resolve(outputFile)), { recursive: true });
await fs.writeFile(path.resolve(outputFile), `${JSON.stringify(payloads, null, 2)}\n`, 'utf8');
console.log(JSON.stringify({ status: 'PASS', callbacks: payloads.length }));
