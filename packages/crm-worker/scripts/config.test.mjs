import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileBudget } from '../src/files/file-budget-config.util.ts';
import { bindDatabase, configureFileBudget, readConfig } from './config.mjs';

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

await test('defaults to opt-in limits except for the single-owner template', async () => {
  const config = await readConfig();
  assert.equal(readFileBudget({}), undefined);
  assert.equal(readFileBudget(config.vars), undefined);
  assert.equal(readFileBudget(config.env.dev.vars), undefined);
  assert.deepEqual(readFileBudget(config.env.production.vars), {
    maxFileMegabytes: 10,
    maxStorageGigabytes: 5,
    maxDailyUploads: 100,
    maxDailyOperations: 10_000,
  });
});

await test('allows overrides independently of login mode and never copies unrelated settings', async () => {
  const config = await readConfig();
  configureFileBudget(config, 'dev', {
    FILE_LIMITS_ENABLED: 'true',
    MAX_STORAGE_GB: '20',
    APP_SECRET: 'ignored',
    AUTH_MODE: 'ignored',
  });
  assert.equal(config.env.dev.vars.AUTH_MODE, 'standard');
  assert.equal(config.env.dev.vars.APP_SECRET, undefined);
  assert.equal(readFileBudget(config.env.dev.vars).maxStorageGigabytes, 20);
  assert.equal(
    readFileBudget(config.env.production.vars).maxStorageGigabytes,
    5,
  );
  configureFileBudget(config, 'production', { FILE_LIMITS_ENABLED: 'false' });
  assert.equal(config.env.production.vars.AUTH_MODE, 'cloudflare-access');
  assert.equal(readFileBudget(config.env.production.vars), undefined);
});

await test('rejects invalid flags, non-integers and byte or counter overflow before applying settings', async () => {
  const config = await readConfig();
  for (const [key, value] of [
    ['FILE_LIMITS_ENABLED', 'yes'],
    ['FILE_LIMITS_ENABLED', ''],
    ['MAX_STORAGE_GB', '0'],
    ['MAX_STORAGE_GB', '9007200'],
    ['MAX_FILE_SIZE_MB', '1.5'],
    ['MAX_FILE_SIZE_MB', '20MB'],
    ['MAX_DAILY_UPLOADS', '-1'],
    ['MAX_DAILY_FILE_OPERATIONS', '1e4'],
    ['MAX_DAILY_FILE_OPERATIONS', '9007199254740992'],
  ]) {
    assert.throws(
      () => configureFileBudget(config, 'production', { [key]: value }),
      new RegExp(key),
    );
  }
  assert.equal(
    readFileBudget(config.env.production.vars).maxStorageGigabytes,
    5,
  );
});
