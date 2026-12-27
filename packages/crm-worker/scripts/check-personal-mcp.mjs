import { readConfig } from './config.mjs';

const subdomain = process.argv[2];
const worker = (await readConfig()).env.production.name;
if (
  !subdomain ||
  ![worker, subdomain].every((label) => /^[a-z0-9-]+$/.test(label))
)
  throw new Error('Expected the workers.dev subdomain without dots');
const endpoint = `https://${worker}.${subdomain}.workers.dev/mcp?mode=meta`;
const {
  ACCESS_MCP_CLIENT_ID: clientId,
  TWENTY_ACCESS_CLIENT_SECRET: clientSecret,
  TWENTY_API_KEY: apiKey,
} = process.env;
if (!clientId || !clientSecret || !apiKey?.startsWith('api_'))
  throw new Error('Check the three settings in .wrangler/mcp/.dev.vars');

const call = async (id, method, params) => {
  const response = await fetch(endpoint, {
    method: 'POST',
    redirect: 'manual',
    signal: AbortSignal.timeout(15000),
    headers: {
      'CF-Access-Client-Id': clientId,
      'CF-Access-Client-Secret': clientSecret,
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      accept: 'application/json',
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  }).catch(() => {
    throw new Error('MCP request failed. Check the hostname and network.');
  });
  if (
    !response.ok ||
    !response.headers.get('content-type')?.includes('application/json')
  )
    throw new Error(
      `MCP ${method} failed (HTTP ${response.status}). Check Access and the API key.`,
    );
  const message = await response.json().catch(() => null);
  if (message?.id !== id || !message.result || message.result.isError)
    throw new Error(`Invalid MCP response for ${method}`);
  return message.result;
};

const initialized = await call(1, 'initialize', {
  protocolVersion: '2025-11-25',
  capabilities: {},
  clientInfo: { name: 'personal-mcp-check', version: '1.0' },
});
if (!initialized.capabilities?.tools)
  throw new Error('MCP server did not advertise tools');
const result = await call(2, 'tools/call', {
  name: 'get_tool_catalog',
  arguments: { categories: ['DATABASE_CRUD'] },
});
const tools = result.structuredContent?.catalog?.DATABASE_CRUD;
if (!Array.isArray(tools)) throw new Error('Missing CRM tool catalog');
const names = new Set(tools.map((tool) => tool.name));
if (![...names].some((name) => name.startsWith('find_many_')))
  throw new Error('The role must be able to read at least one CRM object.');
if (tools.some(({ name }) => /^(destroy|merge)_/.test(name)))
  throw new Error(
    'Permanent deletion or merge is enabled. Check the API key role.',
  );
console.log(
  'MCP OK. Record discovery available. No destroy or merge tools. No records changed.',
);
