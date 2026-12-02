import test from 'node:test';
import assert from 'node:assert/strict';
import { getJob, listJobs, hashKey } from '../lamdas/results-success/results-success.mjs';

function fakeDeps(jobs = []) {
  const teams = {
    [hashKey('key-a')]: { teamId: 'team-a' },
    [hashKey('key-b')]: { teamId: 'team-b' },
  };
  const jobMap = new Map(jobs.map((j) => [`${j.teamId}/${j.jobId}`, j]));
  return {
    getTeam: async (h) => teams[h],
    getJob: async (t, j) => jobMap.get(`${t}/${j}`),
    listJobs: async (t) => [...jobMap.values()].filter((j) => j.teamId === t),
    presignReport: async (key) => `https://reports/${key}`,
  };
}

const req = (key, jobId) => ({
  headers: key ? { 'x-api-key': key } : {},
  pathParameters: jobId ? { jobId } : undefined,
});
const json = (res) => JSON.parse(res.body);

test('no key or wrong key gets 401', async () => {
  const deps = fakeDeps();
  assert.equal((await getJob(req(null, 'j1'), deps)).statusCode, 401);
  assert.equal((await getJob(req('nope', 'j1'), deps)).statusCode, 401);
  assert.equal((await listJobs(req(null), deps)).statusCode, 401);
});

test('missing jobId in path gets 400', async () => {
  const deps = fakeDeps();
  assert.equal((await getJob(req('key-a', null), deps)).statusCode, 400);
});

test('job not found gets 404', async () => {
  const deps = fakeDeps();
  assert.equal((await getJob(req('key-a', 'no-such-job'), deps)).statusCode, 404);
});

test('team B cannot see team A job', async () => {
  const job = { teamId: 'team-a', jobId: 'j1', scanType: 'SAST', status: 'QUEUED', createdAt: '2026-10-31T00:00:00.000Z' };
  const deps = fakeDeps([job]);
  assert.equal((await getJob(req('key-b', 'j1'), deps)).statusCode, 404);
});

test('queued job returns status with no reportUrl', async () => {
  const job = { teamId: 'team-a', jobId: 'j1', scanType: 'SAST', status: 'QUEUED', createdAt: '2026-10-31T00:00:00.000Z' };
  const deps = fakeDeps([job]);
  const res = await getJob(req('key-a', 'j1'), deps);
  assert.equal(res.statusCode, 200);
  const body = json(res);
  assert.equal(body.status, 'QUEUED');
  assert.equal(body.reportUrl, undefined);
});

test('completed job returns summary and signed reportUrl', async () => {
  const job = {
    teamId: 'team-a', jobId: 'j1', scanType: 'SAST', status: 'COMPLETED',
    createdAt: '2026-10-31T00:00:00.000Z', finishedAt: '2026-10-31T00:01:00.000Z',
    reportKey: 'reports/team-a/j1.json',
    summary: { total: 10, high: 5, medium: 3, low: 2 },
  };
  const deps = fakeDeps([job]);
  const res = await getJob(req('key-a', 'j1'), deps);
  assert.equal(res.statusCode, 200);
  const body = json(res);
  assert.equal(body.status, 'COMPLETED');
  assert.deepEqual(body.summary, { total: 10, high: 5, medium: 3, low: 2 });
  assert.equal(body.reportUrl, 'https://reports/reports/team-a/j1.json');
});

test('failed job returns error message and no reportUrl', async () => {
  const job = {
    teamId: 'team-a', jobId: 'j1', scanType: 'PENTEST', status: 'FAILED',
    createdAt: '2026-10-31T00:00:00.000Z', error: 'Scan took too long and was stopped',
  };
  const deps = fakeDeps([job]);
  const res = await getJob(req('key-a', 'j1'), deps);
  assert.equal(res.statusCode, 200);
  const body = json(res);
  assert.equal(body.status, 'FAILED');
  assert.equal(body.error, 'Scan took too long and was stopped');
  assert.equal(body.reportUrl, undefined);
});

test('response never leaks internal fields like uploadKey or targetUrl', async () => {
  const job = {
    teamId: 'team-a', jobId: 'j1', scanType: 'PENTEST', status: 'QUEUED',
    createdAt: '2026-10-31T00:00:00.000Z',
    targetUrl: 'http://internal-host:4000',
    uploadKey: 'uploads/team-a/j1.zip',
  };
  const deps = fakeDeps([job]);
  const body = json(await getJob(req('key-a', 'j1'), deps));
  assert.equal(body.targetUrl, undefined);
  assert.equal(body.uploadKey, undefined);
});

test('listJobs returns all team jobs sorted newest first', async () => {
  const jobs = [
    { teamId: 'team-a', jobId: 'j1', scanType: 'SAST', status: 'COMPLETED', createdAt: '2026-10-31T00:00:00.000Z', reportKey: 'reports/team-a/j1.json', summary: {} },
    { teamId: 'team-a', jobId: 'j2', scanType: 'PENTEST', status: 'QUEUED', createdAt: '2026-10-31T00:05:00.000Z' },
    { teamId: 'team-b', jobId: 'j3', scanType: 'SAST', status: 'QUEUED', createdAt: '2026-10-31T00:03:00.000Z' },
  ];
  const deps = fakeDeps(jobs);
  const res = await listJobs(req('key-a'), deps);
  assert.equal(res.statusCode, 200);
  const { jobs: items } = json(res);
  assert.equal(items.length, 2);
  assert.equal(items[0].jobId, 'j2');
  assert.equal(items[1].jobId, 'j1');
  assert.ok(items[1].reportUrl);
});

test('listJobs returns empty array when team has no jobs', async () => {
  const deps = fakeDeps([]);
  const res = await listJobs(req('key-a'), deps);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(json(res), { jobs: [] });
});