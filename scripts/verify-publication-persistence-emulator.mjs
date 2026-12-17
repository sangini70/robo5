import assert from 'node:assert/strict';
import { createPublicationRecordIfAbsent, getPublicationRecord, updatePublicationRecord, updatePublicationRecordAtomically } from '../src/lib/admin-publication-store.ts';

const baseUrl = 'http://127.0.0.1:38180/v1';
const config = {
  projectId: 'robo5-admin-emulator',
  databaseId: 'robo5-admin-emulator',
  token: 'owner',
  baseUrl,
};
const prefix = `phase5f-${Date.now()}`;
const keys = [];

function record(requestKey, state = 'requested', attempt = 1) {
  return {
    postId: `${prefix}-post`,
    requestKey,
    postVersion: requestKey.split(':').pop(),
    requestedAt: new Date().toISOString(),
    publishDate: null,
    state,
    attempt,
  };
}
async function deleteRecord(requestKey) {
  await fetch(`${baseUrl}/projects/${config.projectId}/databases/${config.databaseId}/documents/publicationRequests/${encodeURIComponent(requestKey)}`, {
    method: 'DELETE',
    headers: { Authorization: 'Bearer owner' },
  });
}

try {
  const firstKey = `${prefix}-post:version-1`;
  const secondKey = `${prefix}-post:version-2`;
  keys.push(firstKey, secondKey);

  const results = await Promise.all(
    Array.from({ length: 8 }, () => createPublicationRecordIfAbsent(config, record(firstKey)))
  );
  assert.equal(results.filter((result) => result.created).length, 1, 'exactly one concurrent claim must create');
  assert.ok(results.every((result) => result.record.requestKey === firstKey));

  const persistedBeforeRestart = await getPublicationRecord(config, firstKey);
  assert.equal(persistedBeforeRestart?.state, 'requested');

  const failed = await updatePublicationRecord(config, {
    ...persistedBeforeRestart,
    state: 'failed',
    failedStage: 'dispatch',
    error: 'mock dispatch failure',
    attempt: persistedBeforeRestart.attempt,
  });
  const failedWithVersion = await getPublicationRecord(config, firstKey);
  const retried = await updatePublicationRecord(config, {
    ...failedWithVersion,
    state: 'requested',
    failedStage: undefined,
    error: undefined,
    attempt: failedWithVersion.attempt + 1,
    lastAttemptAt: new Date().toISOString(),
  }, failedWithVersion.updateTime);
  assert.equal(retried.state, 'requested');
  assert.equal(retried.attempt, 2);

  await Promise.all([
    updatePublicationRecordAtomically(config, firstKey, (current) => ({ ...current, attempt: current.attempt + 1 })),
    updatePublicationRecordAtomically(config, firstKey, (current) => ({ ...current, attempt: current.attempt + 1 })),
  ]);
  const afterConcurrentUpdate = await getPublicationRecord(config, firstKey);
  assert.equal(afterConcurrentUpdate.attempt, 4, 'concurrent state updates must not lose an increment');

  const newer = await createPublicationRecordIfAbsent(config, record(secondKey));
  assert.equal(newer.created, true, 'new post version must have an independent request record');
  assert.notEqual(newer.record.requestKey, retried.requestKey);

  const unauthenticated = await fetch(`${baseUrl}/projects/${config.projectId}/databases/${config.databaseId}/documents/publicationRequests/${encodeURIComponent(firstKey)}`);
  assert.ok([401, 403].includes(unauthenticated.status), `unauthenticated access was ${unauthenticated.status}`);

  console.log(JSON.stringify({
    status: 'PASS',
    atomicConcurrentClaims: results.length,
    createdClaims: results.filter((result) => result.created).length,
    retryAttempt: retried.attempt,
    concurrentStateUpdateAttempt: afterConcurrentUpdate.attempt,
    versionIsolation: true,
    unauthenticatedStatus: unauthenticated.status,
    requestKeys: keys.length,
  }));
} finally {
  for (const key of keys) await deleteRecord(key);
}
