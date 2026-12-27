import { request } from './cloudflare-request.mjs';
import { verifyPrivateBucket } from './private-bucket.mjs';
import { mkdir, writeFile } from 'node:fs/promises';
import { configureFileBudget, readConfig, workerDirectory } from './config.mjs';

const environment = process.argv[2] ?? 'production';
if (!['dev', 'production'].includes(environment))
  throw new Error('Expected dev or production');
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
if (!accountId || !apiToken)
  throw new Error(
    'CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are required',
  );
const config = await readConfig();
configureFileBudget(config, environment, process.env);
const target = config.env[environment];
const database = target.d1_databases[0];
const databases = await request('d1/database?per_page=100');
const buckets = await request('r2/buckets?per_page=1000');
const queues = await request('queues?per_page=100');
const existingDatabase = databases.find(
  (candidate) => candidate.name === database.database_name,
);
const createdDatabase =
  existingDatabase ??
  (await request('d1/database', 'POST', {
    name: database.database_name,
  }));
if (
  !buckets.buckets.some(
    (bucket) => bucket.name === target.r2_buckets[0].bucket_name,
  )
)
  await request('r2/buckets', 'POST', {
    name: target.r2_buckets[0].bucket_name,
  });
await verifyPrivateBucket(request, target.r2_buckets[0].bucket_name);
const queueName = target.queues.producers[0].queue;

if (!queues.some((queue) => queue.queue_name === queueName))
  await request('queues', 'POST', { queue_name: queueName });

await mkdir(workerDirectory + '/.wrangler', { recursive: true, mode: 0o700 });
await writeFile(
  workerDirectory + '/.wrangler/binding.' + environment + '.json',
  JSON.stringify({
    accountId,
    name: database.database_name,
    id: createdDatabase.uuid,
  }),
  { mode: 0o600 },
);
console.log('Provisioned ' + environment + ' storage and queue');
