// Mark Failed Lambda: triggered by the DLQ, Marks a job FAILED when SQS retries are exhausted.
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, UpdateCommand } from '@aws-sdk/lib-dynamodb';

const { JOBS_TABLE } = process.env;

const db = DynamoDBDocumentClient.from(new DynamoDBClient({}));

const awsDeps = {
  now: () => new Date().toISOString(),
  markFailed: async (teamId, jobId, errorMsg, now) => {
    try {
      await db.send(new UpdateCommand({
        TableName: JOBS_TABLE,
        Key: { teamId, jobId },
        // Only mark failed if the job has not already completed or failed
        UpdateExpression: 'SET #s = :failed, #e = :error, finishedAt = :now',
        ConditionExpression: '#s IN (:queued, :running)',
        ExpressionAttributeNames: { '#s': 'status', '#e': 'error' },
        ExpressionAttributeValues: {
          ':failed': 'FAILED',
          ':error': errorMsg,
          ':now': now,
          ':queued': 'QUEUED',
          ':running': 'RUNNING',
        },
      }));
    } catch (err) {
      if (err.name === 'ConditionalCheckFailedException') return;
      throw err;
    }
  },
};

export async function markFailedJobs(event, deps = awsDeps) {
  const now = deps.now();
  for (const record of event.Records) {
    let body;
    try {
      body = JSON.parse(record.body);
    } catch {
      console.error('DLQ message is not valid JSON, skipping:', record.body);
      continue;
    }

    const { teamId, jobId } = body;
    if (!teamId || !jobId) {
      console.error('DLQ message missing teamId or jobId, skipping:', body);
      continue;
    }

    console.log(JSON.stringify({ event: 'dlq_mark_failed', teamId, jobId }));
    await deps.markFailed(teamId, jobId, 'Job failed after all retries were exhausted', now);
  }
}

// Lambda passes (event, context), so the real handler must not take deps as its second argument.
export const handler = (event) => markFailedJobs(event);
