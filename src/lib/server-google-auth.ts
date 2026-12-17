import { createSign } from 'crypto';

const FIRESTORE_SCOPE = 'https://www.googleapis.com/auth/datastore';
const METADATA_TOKEN_URL = 'http://metadata.google.internal/computeMetadata/v1/instance/service-accounts/default/token';
let cachedAccessToken: { token: string; expiresAt: number } | null = null;

function base64Url(input: string | Buffer) {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function useAdc() {
  return process.env.ROBO5_AUTH_MODE === 'adc';
}

async function getMetadataAccessToken() {
  const response = await fetch(METADATA_TOKEN_URL, {
    headers: { 'Metadata-Flavor': 'Google' },
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(`ADC metadata token request failed (${response.status}).`);
  }
  const payload = await response.json();
  if (typeof payload?.access_token !== 'string') {
    throw new Error('ADC metadata response did not contain an access token.');
  }
  const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
  cachedAccessToken = { token: payload.access_token, expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000 };
  return payload.access_token as string;
}

async function getKeyAccessToken() {
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  if (!clientEmail || !privateKey) throw new Error('Firebase server credentials are required.');

  const now = Math.floor(Date.now() / 1000);
  const header = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64Url(JSON.stringify({
    iss: clientEmail,
    scope: FIRESTORE_SCOPE,
    aud: 'https://oauth2.googleapis.com/token',
    iat: now,
    exp: now + 3600,
  }));
  const unsigned = `${header}.${claim}`;
  const signer = createSign('RSA-SHA256');
  signer.update(unsigned);
  const assertion = `${unsigned}.${base64Url(signer.sign(privateKey))}`;
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!response.ok) throw new Error('Unable to authenticate to Firestore.');
  const payload = await response.json();
  if (typeof payload?.access_token !== 'string') throw new Error('Firestore access token was not returned.');
  const expiresIn = typeof payload.expires_in === 'number' ? payload.expires_in : 3600;
  cachedAccessToken = { token: payload.access_token, expiresAt: Date.now() + Math.max(60, expiresIn - 60) * 1000 };
  return payload.access_token as string;
}

export async function getFirestoreServerAccessToken() {
  if (cachedAccessToken && cachedAccessToken.expiresAt > Date.now()) return cachedAccessToken.token;
  if (useAdc()) return getMetadataAccessToken();
  return getKeyAccessToken();
}
