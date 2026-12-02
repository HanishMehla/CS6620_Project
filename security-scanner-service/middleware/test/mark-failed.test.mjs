import test from 'node:test';
import assert from 'node:assert/strict';
import { markFailedJobs as handler } from '../lamdas/mark-failed/mark-failed.mjs';

function fakeDeps() {
  const calls = [];
  return {
    calls,
    now: () => '2026-10-31T00:00:00.000Z',
    markFailed: async (teamId, jobId, error, now) => {
      calls.push({ teamId, jobId, error, now });
    },
  };
}

const event = (records) => ({ Records: records });
const record = (body) => ({ body: typeof body === 'string' ? body : JSON.stringify(body) });

test('marks a valid DLQ message as FAILED', async () => {
  const deps = fakeDeps();
  await handler(event([record({ teamId: 'team-a', jobId: 'j1' })]), deps);
  assert.equal(deps.calls.length, 1);
  assert.equal(deps.calls[0].teamId, 'team-a');
  assert.equal(deps.calls[0].jobId, 'j1');
  assert.ok(deps.calls[0].error);
});

test('processes multiple DLQ records in one batch', async () => {
  const deps = fakeDeps();
  await handler(event([
    record({ teamId: 'team-a', jobId: 'j1' }),
    record({ teamId: 'team-b', jobId: 'j2' }),
  ]), deps);
  assert.equal(deps.calls.length, 2);
});

test('skips records that are not valid JSON', async () => {
  const deps = fakeDeps();
  await handler(event([record('not json')]), deps);
  assert.equal(deps.calls.length, 0);
});

test('skips records missing teamId or jobId', async () => {
  const deps = fakeDeps();
  await handler(event([
    record({ teamId: 'team-a' }),
    record({ jobId: 'j1' }),
    record({}),
  ]), deps);
  assert.equal(deps.calls.length, 0);
});

test('continues processing remaining records after a bad one', async () => {
  const deps = fakeDeps();
  await handler(event([
    record('not json'),
    record({ teamId: 'team-a', jobId: 'j1' }),
  ]), deps);
  assert.equal(deps.calls.length, 1);
  assert.equal(deps.calls[0].jobId, 'j1');
});