import { createHmac, timingSafeEqual } from 'crypto';
import { NextResponse } from 'next/server';
import {
  getPublicationRecord,
  updatePublicationRecordAtomically,
  type PublicationStoreConfig,
} from '../../../../src/lib/admin-publication-store';
import { getFirestoreServerAccessToken } from '../../../../src/lib/server-google-auth';
import { isAdminServiceRuntime } from '../../../../src/lib/admin-service-runtime';

type CallbackPayload = {
  requestKey: string;
  postId: string;
  postVersion: string;
  attemptId: string;
  workflowRunId: string;
  callbackId: string;
  buildStatus: 'success' | 'failed';
  deploymentStatus: 'success' | 'failed';
  artifactVersion: string;
  failedStage?: 'json' | 'build' | 'hosting';
  error?: string;
  sentAt: string;
};

function errorResponse(message: string, status: number) {
  return NextResponse.json({ success: false, error: message }, { status });
}
function isEmulatorMode() {
  return process.env.ROBO5_EMULATOR_MODE === 'true'
    && process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID === 'robo5-admin-emulator'
    && process.env.NEXT_PUBLIC_FIREBASE_DATABASE_ID === 'robo5-admin-emulator';
}

async function getCallbackConfig(): Promise<PublicationStoreConfig> {
  const emulator = isEmulatorMode();
  if (!emulator && process.env.ROBO5_AUTH_MODE !== 'adc') {
    throw new Error('Production publication callback requires ADC authentication.');
  }
  const projectId = emulator ? 'robo5-admin-emulator' : process.env.FIREBASE_PROJECT_ID;
  const databaseId = emulator ? 'robo5-admin-emulator' : (process.env.FIREBASE_DATABASE_ID || '(default)');
  const token = emulator
    ? 'owner'
    : await getFirestoreServerAccessToken();
  if (!projectId || !databaseId || !token) throw new Error('Publication callback target is not configured.');
  return {
    projectId,
    databaseId,
    token,
    baseUrl: emulator ? 'http://127.0.0.1:38180/v1' : 'https://firestore.googleapis.com/v1',
  };
}

function verifySignature(rawBody: string, signature: string, secret: string) {
  const expected = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex');
  const received = signature.replace(/^sha256=/i, '').trim();
  if (!received || received.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(received, 'utf8'), Buffer.from(expected, 'utf8'));
}

function validatePayload(value: any): value is CallbackPayload {
  return value && typeof value.requestKey === 'string'
    && typeof value.postId === 'string'
    && typeof value.postVersion === 'string'
    && typeof value.attemptId === 'string'
    && typeof value.workflowRunId === 'string'
    && typeof value.callbackId === 'string'
    && (value.buildStatus === 'success' || value.buildStatus === 'failed')
    && (value.deploymentStatus === 'success' || value.deploymentStatus === 'failed')
    && typeof value.artifactVersion === 'string'
    && typeof value.sentAt === 'string';
}

async function getCurrentPostVersion(config: PublicationStoreConfig, postId: string) {
  const url = `${config.baseUrl}/projects/${encodeURIComponent(config.projectId)}/databases/${encodeURIComponent(config.databaseId)}/documents/posts/${encodeURIComponent(postId)}`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${config.token}` } });
  if (!response.ok) return null;
  const document = await response.json();
  const updatedAt = document?.fields?.updatedAt?.timestampValue;
  return typeof updatedAt === 'string' ? updatedAt : null;
}

export async function POST(request: Request) {
  if (isAdminServiceRuntime()) return errorResponse('Not found.', 404);

  const secret = process.env.ROBO5_PUBLICATION_CALLBACK_SECRET;
  if (!secret) return errorResponse('Publication callback is not configured.', 503);

  const rawBody = await request.text();
  const signature = request.headers.get('x-robo5-publication-signature') || '';
  if (!verifySignature(rawBody, signature, secret)) return errorResponse('Invalid callback signature.', 401);

  let payload: CallbackPayload;
  try {
    const parsed = JSON.parse(rawBody);
    if (!validatePayload(parsed)) return errorResponse('Invalid callback payload.', 400);
    payload = parsed;
  } catch {
    return errorResponse('Invalid callback JSON.', 400);
  }

  const sentAt = new Date(payload.sentAt);
  if (Number.isNaN(sentAt.getTime()) || Math.abs(Date.now() - sentAt.getTime()) > 10 * 60 * 1000) {
    return errorResponse('Callback timestamp is outside the accepted window.', 401);
  }

  const publicationMode = String(process.env.ROBO5_PUBLICATION_MODE || '').trim().toLowerCase();
  if (publicationMode !== 'complete') {
    return errorResponse('Publication callback processing is disabled.', 503);
  }

  let config: PublicationStoreConfig;
  try {
    config = await getCallbackConfig();
  } catch {
    return errorResponse('Publication callback target is not configured.', 503);
  }

  const record = await getPublicationRecord(config, payload.requestKey);
  if (!record) return errorResponse('Publication request was not found.', 404);
  if (record.postId !== payload.postId || record.postVersion !== payload.postVersion) {
    return errorResponse('Publication request version mismatch.', 409);
  }
  if (record.attemptId !== payload.attemptId) return errorResponse('Publication attempt mismatch.', 409);

  const currentPostVersion = await getCurrentPostVersion(config, payload.postId);
  const currentVersionMs = currentPostVersion ? new Date(currentPostVersion).getTime() : NaN;
  const payloadVersionMs = new Date(payload.postVersion).getTime();
  if (currentPostVersion && (!Number.isNaN(currentVersionMs) && !Number.isNaN(payloadVersionMs)
    ? currentVersionMs !== payloadVersionMs
    : currentPostVersion !== payload.postVersion)) {
    return errorResponse('Publication result is for an obsolete post version.', 409);
  }

  if (record.state === 'published') {
    if (record.callbackId === payload.callbackId) {
      return NextResponse.json({ success: true, duplicate: true, state: 'published' });
    }
    return errorResponse('A different callback already completed this request.', 409);
  }

  const successfulDeployment = payload.buildStatus === 'success'
    && payload.deploymentStatus === 'success'
    && payload.artifactVersion === payload.postVersion;
  const nextState = successfulDeployment ? 'published' as const : 'failed' as const;
  const next = await updatePublicationRecordAtomically(config, payload.requestKey, (current) => {
    // The transaction must re-check the terminal state. A concurrent callback
    // can pass the read above after another callback has already committed.
    if (current.state === 'published') return current;
    return {
      ...current,
      state: nextState,
      workflowRunId: payload.workflowRunId,
      callbackId: payload.callbackId,
      buildStatus: payload.buildStatus,
      deploymentStatus: payload.deploymentStatus,
      artifactVersion: payload.artifactVersion,
      ...(successfulDeployment
        ? { completedAt: new Date().toISOString(), failedStage: undefined, error: undefined }
        : {
            failedStage: payload.failedStage || (payload.buildStatus === 'failed' ? 'build' : 'hosting'),
            error: payload.error || 'Publication pipeline did not complete successfully.',
          }),
    };
  });

  if (next.state === 'published') {
    if (next.callbackId === payload.callbackId) {
      return NextResponse.json({ success: true, duplicate: true, state: 'published' });
    }
    return errorResponse('A different callback already completed this request.', 409);
  }

  return NextResponse.json({ success: true, duplicate: false, state: next.state });
}
