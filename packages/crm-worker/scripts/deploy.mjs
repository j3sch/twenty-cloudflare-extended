import { request } from './cloudflare-request.mjs';
import { verifyPrivateBucket } from './private-bucket.mjs';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import {
  bindDatabase,
  configureFileBudget,
  readConfig,
  workerDirectory,
} from './config.mjs';

const environment = process.argv[2] ?? 'production';
if (!['dev', 'production'].includes(environment))
  throw new Error('Expected dev or production');
const config = await readConfig();
configureFileBudget(config, environment, process.env);
const mcpClientId = process.env.ACCESS_MCP_CLIENT_ID?.trim();
const binding = JSON.parse(
  await readFile(
    workerDirectory + '/.wrangler/binding.' + environment + '.json',
    'utf8',
  ),
);
bindDatabase(config, environment, binding, process.env.CLOUDFLARE_ACCOUNT_ID);
const configPath =
  workerDirectory + '/wrangler.' + environment + '.local.jsonc';
if (
  process.env.CI === 'true' &&
  (!process.env.APP_SECRET || !process.env.OPERATIONS_TOKEN)
)
  throw new Error('CI requires stable APP_SECRET and OPERATIONS_TOKEN secrets');
const secretsPath = `${workerDirectory}/.wrangler/secrets.${environment}.json`;
await mkdir(`${workerDirectory}/.wrangler`, { recursive: true });
let existingSecrets = {};
try {
  existingSecrets = JSON.parse(await readFile(secretsPath, 'utf8'));
} catch (error) {
  if (error.code !== 'ENOENT') throw error;
}
const secrets = {
  ...existingSecrets,
  APP_SECRET:
    process.env.APP_SECRET ||
    existingSecrets.APP_SECRET ||
    randomBytes(48).toString('base64url'),
  OPERATIONS_TOKEN:
    process.env.OPERATIONS_TOKEN ||
    existingSecrets.OPERATIONS_TOKEN ||
    randomBytes(48).toString('base64url'),
};
delete secrets.TURNSTILE_SECRET_KEY;
if (environment === 'production') {
  if (config.env.production.vars.AUTH_MODE !== 'cloudflare-access')
    throw new Error('Production requires Cloudflare Access');
  for (const key of [
    'ACCESS_TEAM_DOMAIN',
    'ACCESS_AUD',
    'ACCESS_OWNER_EMAIL',
  ]) {
    const value = (process.env[key] ?? existingSecrets[key])?.trim();
    if (!value) throw new Error(`Missing production setting: ${key}`);
    secrets[key] = value;
  }
  if (!/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(secrets.ACCESS_TEAM_DOMAIN))
    throw new Error(
      'ACCESS_TEAM_DOMAIN must be the team hostname without https://',
    );
  if (!/^[a-f0-9]{64}$/i.test(secrets.ACCESS_AUD))
    throw new Error('ACCESS_AUD must be the application AUD tag');
  if (!/^[^@\s,]+@[^@\s,]+\.[^@\s,]+$/.test(secrets.ACCESS_OWNER_EMAIL))
    throw new Error('ACCESS_OWNER_EMAIL must be one email address');
  if (mcpClientId && !/^[a-f0-9]{32}\.access$/.test(mcpClientId))
    throw new Error(
      'ACCESS_MCP_CLIENT_ID must be the Access service token Client ID',
    );
}
for (const key of ['GOOGLE_CLIENT_SECRET', 'MICROSOFT_CLIENT_SECRET'])
  if (process.env[key]) secrets[key] = process.env[key];
await verifyPrivateBucket(
  request,
  config.env[environment].r2_buckets[0].bucket_name,
);
await writeFile(secretsPath, `${JSON.stringify(secrets)}\n`, { mode: 0o600 });
await chmod(secretsPath, 0o600);
// Wrangler resolves relative paths from the configuration file's directory.
await writeFile(configPath, JSON.stringify(config, null, 2), { mode: 0o600 });
const run = (args) => {
  const result = spawnSync(
    process.execPath,
    [
      '../../node_modules/wrangler/bin/wrangler.js',
      ...args,
      '--config',
      configPath,
      '--env',
      environment,
    ],
    {
      cwd: workerDirectory,
      stdio: 'inherit',
      env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
    },
  );
  if (result.status !== 0) throw new Error(`Wrangler ${args[0]} failed`);
};
run(['d1', 'migrations', 'apply', 'CORE_DB', '--remote']);
run([
  'deploy',
  '--secrets-file',
  secretsPath,
  ...(environment === 'production' && mcpClientId
    ? ['--var', `ACCESS_MCP_CLIENT_ID:${mcpClientId}`]
    : []),
]);
console.log(
  `Secrets are retained in ${secretsPath}; keep an encrypted operator copy outside this repository.`,
);
