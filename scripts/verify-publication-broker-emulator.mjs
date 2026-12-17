import assert from 'node:assert/strict';
import {
  canRetryPublication,
  createPublicationRecord,
  getNextPendingPublicationDate,
  markPublicationFailed,
  markPublicationProcessing,
  markPublicationPublished,
  runMockPublicationPipeline,
} from '../src/lib/admin-publication-broker.ts';

const now = new Date('2026-12-11T00:00:00.000Z');
const future = new Date('2026-12-11T15:00:00+09:00').toISOString();
const later = new Date('2026-12-11T08:00:00.000Z').toISOString();
const immediate = { id: 'synthetic-immediate', status: 'published', updatedAt: now.toISOString() };

assert.equal(getNextPendingPublicationDate([
  { id: 'draft', status: 'draft', publishDate: future },
  { id: 'later', status: 'published', publishDate: later },
  { id: 'earlier', status: 'published', publishDate: future },
], now), future);
assert.equal(future, '2026-12-11T06:00:00.000Z');

let record = createPublicationRecord(immediate, now);
assert.equal(record.state, 'requested');
record = markPublicationProcessing(record);
assert.equal(record.state, 'processing');
const success = runMockPublicationPipeline(immediate);
assert.equal(success.state, 'published');
record = markPublicationPublished(record);
assert.equal(record.state, 'published');
assert.equal(createPublicationRecord(immediate, now, record).state, 'published');

const scheduled = createPublicationRecord({ id: 'synthetic-scheduled', status: 'published', publishDate: future, updatedAt: now.toISOString() }, now);
assert.equal(scheduled.state, 'scheduled');
assert.equal(createPublicationRecord({ id: 'synthetic-scheduled', status: 'published', publishDate: later, updatedAt: now.toISOString() }, now).state, 'scheduled');
assert.equal(runMockPublicationPipeline({ id: 'synthetic-failure', status: 'published', updatedAt: now.toISOString() }, { failAt: 'build' }).state, 'failed');
const failed = markPublicationFailed(record, 'hosting', 'synthetic hosting failure');
assert.equal(failed.state, 'failed');
assert.equal(canRetryPublication(failed), true);

assert.equal(getNextPendingPublicationDate([
  { id: 'cancelled', status: 'draft', publishDate: future },
], now), null);

console.log('PUBLICATION BROKER EMULATOR PASS');
