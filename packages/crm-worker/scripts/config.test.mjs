import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindDatabase, readConfig } from './config.mjs';

const binding = {
  accountId: 'test',
  name: 'twenty-core-extended-dev',
  id: '12345678-1111-4444-8888-0123456789ab',
};
await test('injects only the requested environment binding', async () => {
  const config = bindDatabase(await readConfig(), 'dev', binding, 'test');
  assert.equal(config.env.dev.d1_databases[0].database_id, binding.id);
  assert.equal(
    config.env.production.d1_databases[0].database_id,
    '00000000-0000-0000-0000-000000000000',
  );
  assert.equal(config.env.dev.workers_dev, false);
  assert.equal(config.env.dev.preview_urls, false);
  assert.notEqual(
    config.env.dev.r2_buckets[0].bucket_name,
    config.env.production.r2_buckets[0].bucket_name,
  );
  assert.notEqual(
    config.env.dev.queues.producers[0].queue,
    config.env.production.queues.producers[0].queue,
  );
});
await test('refuses another account, environment or placeholder', async () => {
  const config = await readConfig();
  assert.throws(() => bindDatabase(config, 'dev', binding, 'another'));
  assert.throws(() => bindDatabase(config, 'production', binding, 'test'));
  assert.throws(() =>
    bindDatabase(
      config,
      'dev',
      { ...binding, id: config.env.dev.d1_databases[0].database_id },
      'test',
    ),
  );
});
