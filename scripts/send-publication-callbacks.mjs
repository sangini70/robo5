import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const requiredFields = [
  'requestKey', 'postId', 'postVersion', 'attemptId', 'workflowRunId',
  'callbackId', 'buildStatus', 'deploymentStatus', 'artifactVersion', 'sentAt',
];

function validatePayload(payload) {
  return payload && requiredFields.every((field) => typeof payload[field] === 'string' && payload[field].length > 0)
    && ['success', 'failed'].includes(payload.buildStatus)
    && ['success', 'failed'].includes(payload.deploymentStatus);
}

function sign(raw, secret) {
  return crypto.createHmac('sha256', secret).update(raw, 'utf8').digest('hex');
}

async function sendPublicationCallbacks({
  callbackUrl,
  secret,
  payloadFile,
  idToken = '',
  requireIdToken = false,
  fetchImpl = fetch,
}) {
  if (requireIdToken && !idToken) {
    throw new Error('Cloud Run callback ID token is required.');
  }

  const raw = await fs.readFile(path.resolve(payloadFile), 'utf8');
  const parsed = JSON.parse(raw);
  const payloads = Array.isArray(parsed) ? parsed : [parsed];
  if (payloads.some((payload) => !validatePayload(payload))) {
    throw new Error('Callback payload file contains an invalid payload.');
  }

  const results = [];
  for (const payload of payloads) {
    const body = JSON.stringify(payload);
    let lastError;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      try {
        const response = await fetchImpl(callbackUrl, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-robo5-publication-signature': `sha256=${sign(body, secret)}`,
            ...(idToken ? { 'x-serverless-authorization': `Bearer ${idToken}` } : {}),
          },
          body,
        });
        const responseBody = await response.text();
        if (!response.ok) throw new Error(`Callback failed (${response.status}): ${responseBody}`);
        results.push({ requestKey: payload.requestKey, callbackId: payload.callbackId, status: response.status });
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
      }
    }
    if (lastError) throw lastError;
  }
  return { status: 'PASS', sent: results.length, results };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const callbackUrl = String(process.env.ROBO5_PUBLICATION_CALLBACK_URL || '').trim();
  const secret = String(process.env.ROBO5_PUBLICATION_CALLBACK_SECRET || '').trim();
  const payloadFile = String(process.env.PUBLICATION_CALLBACK_PAYLOAD_FILE || '').trim();
  const idToken = String(process.env.ROBO5_PUBLICATION_CALLBACK_ID_TOKEN || '').trim();
  const requireIdToken = String(process.env.ROBO5_PUBLICATION_CALLBACK_REQUIRE_ID_TOKEN || '').trim() === 'true';
  if (!callbackUrl || !secret || !payloadFile || (requireIdToken && !idToken)) {
    console.error('Callback URL, secret, and PUBLICATION_CALLBACK_PAYLOAD_FILE are required.');
    process.exit(1);
  }
  console.log(JSON.stringify(await sendPublicationCallbacks({
    callbackUrl,
    secret,
    payloadFile,
    idToken,
    requireIdToken,
  })));
}

export { sendPublicationCallbacks, validatePayload };
