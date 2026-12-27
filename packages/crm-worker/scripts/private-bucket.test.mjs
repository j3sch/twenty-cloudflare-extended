import assert from 'node:assert/strict';
import { test } from 'node:test';
import { verifyPrivateBucket } from './private-bucket.mjs';

const verify = (overrides = {}) =>
  verifyPrivateBucket(
    async (path) =>
      ({
        'r2/buckets/files': { storage_class: 'Standard' },
        'r2/buckets/files/domains/managed': { enabled: false },
        'r2/buckets/files/domains/custom': { domains: [] },
        ...overrides,
      })[path],
    'files',
  );

await test('accepts a private Standard bucket', () => verify());
await test('rejects metered storage without a free allocation', () =>
  assert.rejects(
    verify({ 'r2/buckets/files': { storage_class: 'InfrequentAccess' } }),
    /Standard/,
  ));
await test('rejects public access or incomplete domain information', async () => {
  for (const overrides of [
    { 'r2/buckets/files/domains/managed': { enabled: true } },
    { 'r2/buckets/files/domains/custom': { domains: [{ enabled: true }] } },
    { 'r2/buckets/files/domains/custom': {} },
    { 'r2/buckets/files/domains/managed': null },
  ])
    await assert.rejects(verify(overrides), /public/);
});
