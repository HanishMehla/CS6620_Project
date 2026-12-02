// Get Results Success Lambda: returns job status and a signed S3 link when the scan is done.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, QueryCommand } from '@aws-sdk/lib-dynamodb';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { createHash } from 'node:crypto';

const { JOBS_TABLE, TEAMS_TABLE, BUCKET } = process.env;

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const s3 = new S3Client({ requestChecksumCalculation: 'WHEN_REQUIRED' });
const REPORT_URL_TTL = 900;

export const hashKey = (key) => createHash('sha256').update(key).digest('hex');

const reply = (statusCode, body) => ({
  statusCode,
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

async function authenticate(event, deps) {
  const key = event.headers?.['x-api-key'];
  if (!key) return null;
  return deps.getTeam(hashKey(key));
}

const awsDeps = {
  getTeam: async (apiKeyHash) =>
    (await db.send(new GetCommand({ TableName: TEAMS_TABLE, Key: { apiKeyHash } }))).Item,
  getJob: async (teamId, jobId) =>
    (await db.send(new GetCommand({ TableName: JOBS_TABLE, Key: { teamId, jobId } }))).Item,
  listJobs: async (teamId) =>
    (await db.send(new QueryCommand({
      TableName: JOBS_TABLE,
      KeyConditionExpression: 'teamId = :t',
      ExpressionAttributeValues: { ':t': teamId },
      ConsistentRead: true,
    }))).Items || [],
  presignReport: (Key) =>
    getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key }), { expiresIn: REPORT_URL_TTL }),
};

function safeJob(job, reportUrl) {
  const out = {
    jobId: job.jobId,
    scanType: job.scanType,
    status: job.status,
    createdAt: job.createdAt,
  };
  if (job.updatedAt) out.updatedAt = job.updatedAt;
  if (job.startedAt) out.startedAt = job.startedAt;
  if (job.finishedAt) out.finishedAt = job.finishedAt;
  if (job.summary) out.summary = job.summary;
  if (job.error) out.error = job.error;
  if (reportUrl) out.reportUrl = reportUrl;
  return out;
}

export async function getJob(event, deps = awsDeps) {
  const team = await authenticate(event, deps);
  if (!team) return reply(401, { error: 'Missing or invalid x-api-key' });

  const jobId = event.pathParameters?.jobId;
  if (!jobId) return reply(400, { error: 'jobId is required' });

  const job = await deps.getJob(team.teamId, jobId);
  if (!job) return reply(404, { error: 'Job not found' });

  let reportUrl;
  if (job.status === 'COMPLETED' && job.reportKey) {
    reportUrl = await deps.presignReport(job.reportKey);
  }

  return reply(200, safeJob(job, reportUrl));
}

export async function listJobs(event, deps = awsDeps) {
  const team = await authenticate(event, deps);
  if (!team) return reply(401, { error: 'Missing or invalid x-api-key' });

  const jobs = await deps.listJobs(team.teamId);

  const items = await Promise.all(
    jobs
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(async (job) => {
        let reportUrl;
        if (job.status === 'COMPLETED' && job.reportKey) {
          reportUrl = await deps.presignReport(job.reportKey);
        }
        return safeJob(job, reportUrl);
      }),
  );

  return reply(200, { jobs: items });
}

export const handler = (event) =>
  (event.pathParameters?.jobId ? getJob : listJobs)(event);