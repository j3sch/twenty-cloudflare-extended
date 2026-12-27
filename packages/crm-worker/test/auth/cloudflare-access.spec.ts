import { createExecutionContext, env } from 'cloudflare:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';

import worker from '@/index';
import {
  clearCoreTestDatabase,
  setupCoreTestDatabase,
  type Result,
} from '../utils/auth-test.util';
import activateFixture from '../../contract/fixtures/auth-signup-onboarding/012-ActivateWorkspace.json';
import profileFixture from '../../contract/fixtures/auth-signup-onboarding/017-UpdateWorkspaceMemberSettings.json';

const ORIGIN = 'https://crm.example.com';
const OWNER = 'owner@example.com';
const AUDIENCE = 'a'.repeat(64);
const DOMAIN = 'personal.cloudflareaccess.com';
const CLIENT_ID = `${'b'.repeat(32)}.access`;
const serviceClaims = { sub: '', email: undefined, common_name: CLIENT_ID };
const configuration: Env = {
  ...env,
  AUTH_MODE: 'cloudflare-access',
  ACCESS_TEAM_DOMAIN: DOMAIN,
  ACCESS_AUD: AUDIENCE,
  ACCESS_OWNER_EMAIL: OWNER,
};
const withService = { ...configuration, ACCESS_MCP_CLIENT_ID: CLIENT_ID };

let keys: Awaited<ReturnType<typeof generateKeyPair>>;
let assertion: string;
const issueAssertion = (claims: Record<string, unknown> = {}) =>
  new SignJWT({
    type: 'app',
    sub: 'owner-id',
    email: OWNER.toUpperCase(),
    iss: `https://${DOMAIN}`,
    aud: [AUDIENCE],
    exp: Math.floor(Date.now() / 1000) + 600,
    ...claims,
  })
    .setIssuedAt()
    .setProtectedHeader({ alg: 'RS256', kid: 'test' })
    .sign(keys.privateKey);

beforeAll(async () => {
  await setupCoreTestDatabase();
  keys = await generateKeyPair('RS256');
  assertion = await issueAssertion();
});
beforeEach(async () => {
  await clearCoreTestDatabase();
  const key = await exportJWK(keys.publicKey);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input) !== `https://${DOMAIN}/cdn-cgi/access/certs`)
      throw new Error('Unexpected request');
    return Response.json({
      keys: [{ ...key, kid: 'test', alg: 'RS256', use: 'sig' }],
    });
  });
});
afterEach(() => {
  vi.restoreAllMocks();
});

const request = (
  path: string,
  headers: Record<string, string> = {},
  body?: string,
  settings = configuration,
) =>
  worker.fetch(
    new Request(ORIGIN + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        origin: ORIGIN,
        'cf-access-jwt-assertion': assertion,
        'x-crm-session-cookie': '1',
        'content-type': 'application/json',
        ...headers,
      },
      body,
    }),
    settings,
    createExecutionContext(),
  );

const login = (headers: Record<string, string> = {}) =>
  request('/auth/access', headers, '');

const metadata = async <TData = Record<string, unknown>>(
  cookie: string,
  query: string,
  variables = {},
) => {
  const response = await request(
    '/metadata',
    { cookie },
    JSON.stringify({ query, variables }),
  );
  return response.json<Result<TData>>();
};

it('requires the signed assertion on UI, file and API routes, even with a CRM cookie', async () => {
  const cookie = (await login()).headers.getSetCookie()[0].split(';')[0];
  for (const path of [
    '/',
    '/assets/example.js',
    '/client-config',
    '/metadata',
    '/graphql',
    '/mcp',
    '/rest/people',
    '/file/picture/id',
    '/cloudflare/operations',
  ]) {
    const response = await request(path, {
      cookie,
      'cf-access-jwt-assertion': '',
      'cf-access-authenticated-user-email': OWNER,
    });
    expect(response.status).toBe(401);
  }
  expect(
    (
      await request('/', {}, undefined, {
        ...configuration,
        ACCESS_AUD: undefined,
      })
    ).status,
  ).toBe(503);
  expect(
    (await request('/', {}, undefined, { ...configuration, AUTH_MODE: '' }))
      .status,
  ).toBe(503);
});

it('checks signature, issuer, audience, expiry, token type, owner and request origin before creating data', async () => {
  for (const claims of [
    { iss: 'https://another.cloudflareaccess.com' },
    { aud: ['other'] },
    { exp: 1 },
    { email: 'other@example.com' },
    { type: 'org' },
  ]) {
    const response = await login({
      'cf-access-jwt-assertion': await issueAssertion(claims),
    });
    expect([401, 403]).toContain(response.status);
  }
  const [header, payload, signature] = assertion.split('.');
  const invalid = [
    header,
    payload,
    (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1),
  ].join('.');
  expect((await login({ 'cf-access-jwt-assertion': invalid })).status).toBe(
    401,
  );
  expect((await login({ origin: 'https://other.example.com' })).status).toBe(
    403,
  );
  expect((await login({ 'x-crm-session-cookie': '' })).status).toBe(403);
  expect(await env.CORE_DB.prepare('SELECT * FROM "user"').first()).toBeNull();
});

it('starts a reusable owner session, skips team invitations and revokes it on logout', async () => {
  const result = await login();
  expect(result.status).toBe(204);
  const issued = result.headers.getSetCookie()[0];
  expect(issued).toMatch(/^__Host-crm-session=/);
  expect(issued).toContain('HttpOnly');
  expect(issued).toContain('Secure');
  const cookie = issued.split(';')[0];
  expect((await login({ cookie })).headers.getSetCookie()).toHaveLength(0);
  expect(
    await env.CORE_DB.prepare(
      'SELECT "email", "passwordHash" FROM "user"',
    ).first(),
  ).toEqual({ email: OWNER, passwordHash: '' });
  expect(
    (await metadata(cookie, activateFixture.query, { input: {} })).errors,
  ).toBeUndefined();
  const current = await metadata(
    cookie,
    '{ currentUser { isWorkspaceCreator workspaceMember { id } currentUserWorkspace { permissionFlags } } }',
  );
  expect(current.data?.currentUser).toMatchObject({
    isWorkspaceCreator: true,
    currentUserWorkspace: {
      permissionFlags: expect.arrayContaining(['WORKSPACE_MEMBERS']),
    },
  });
  const member = await env.CORE_DB.prepare(
    'SELECT "workspaceMemberId" FROM "userWorkspace"',
  ).first();
  expect(
    (
      await metadata(cookie, profileFixture.query, {
        input: {
          workspaceMemberId: member!.workspaceMemberId,
          update: { name: { firstName: 'Alex', lastName: '' } },
        },
      })
    ).errors,
  ).toBeUndefined();
  expect(
    (await metadata(cookie, '{ currentUser { onboardingStatus } }')).data,
  ).toMatchObject({
    currentUser: { onboardingStatus: 'COMPLETED' },
  });
  expect((await metadata(cookie, 'mutation { signOut }')).data?.signOut).toBe(
    true,
  );
  expect(
    (await metadata(cookie, '{ currentUser { id } }')).errors?.[0].extensions
      .code,
  ).toBe('UNAUTHENTICATED');
  const renewed = await login({ cookie });
  expect(renewed.headers.getSetCookie()[0].split(';')[0]).not.toBe(cookie);
  expect(
    await env.CORE_DB.prepare(
      'SELECT COUNT(*) AS count FROM "workspace"',
    ).first(),
  ).toEqual({ count: 1 });
  const other = 'new-owner@example.com';
  const refused = await request(
    '/auth/access',
    { 'cf-access-jwt-assertion': await issueAssertion({ email: other }) },
    '',
    { ...configuration, ACCESS_OWNER_EMAIL: other },
  );
  expect(refused.status).toBe(403);
});

it('disables alternate logins and invitations on the server, including aliased mutations', async () => {
  expect(await (await request('/client-config')).json()).toMatchObject({
    isCloudflareAccessEnabled: true,
    authProviders: { google: false, microsoft: false, password: false },
  });
  expect((await request('/auth/google')).status).toBe(404);
  const cookie = (await login()).headers.getSetCookie()[0].split(';')[0];
  for (const operation of [
    'signUp(email:"other@example.com", password:"password") { __typename }',
    'signIn(email:"owner@example.com", password:"password") { __typename }',
    'signUpInNewWorkspace { __typename }',
    'emailPasswordResetLink(email:"owner@example.com") { __typename }',
    'sendInvitations(emails:["other@example.com"]) { __typename }',
  ]) {
    const result = await metadata(cookie, `mutation { attempt: ${operation} }`);
    expect(result.errors?.[0].extensions.code).toBe('FORBIDDEN');
  }
});

it('restricts a signed service identity to POST /mcp with a CRM API key', async () => {
  const headers = {
    'cf-access-jwt-assertion': await issueAssertion(serviceClaims),
    authorization: 'Bearer api_invalid',
  };
  for (const path of [
    '/',
    '/assets/example.js',
    '/auth/access',
    '/metadata',
    '/graphql',
    '/rest/people',
    '/mcp/',
    '/mcp/v1',
    '/oauth/token',
    '/cloudflare/operations',
  ])
    expect((await request(path, headers, '{}', withService)).status).toBe(403);
  expect((await request('/mcp', headers, undefined, withService)).status).toBe(
    403,
  );
  expect((await request('/mcp', headers, '{}')).status).toBe(403);
  for (const claims of [
    { common_name: 'other.access' },
    { common_name: undefined },
    { sub: 'user-id' },
    { email: OWNER },
    { sub: 'user-id', email: OWNER },
    { type: 'org' },
    { aud: ['other'] },
    { iss: 'https://other.cloudflareaccess.com' },
    { exp: 1 },
  ]) {
    const response = await request(
      '/mcp',
      {
        ...headers,
        'cf-access-client-id': CLIENT_ID,
        'cf-access-jwt-assertion': await issueAssertion({
          ...serviceClaims,
          ...claims,
        }),
      },
      '{}',
      withService,
    );
    expect([401, 403]).toContain(response.status);
    expect(await response.text()).toBe('');
  }
  expect(await env.CORE_DB.prepare('SELECT * FROM "user"').first()).toBeNull();
});

it('uses only the API key role for service MCP calls even with an owner cookie', async () => {
  const owner = await request('/auth/access', {}, '', withService);
  const cookie = owner.headers.getSetCookie()[0].split(';')[0];
  await metadata(cookie, activateFixture.query, { input: {} });
  const serviceAssertion = await issueAssertion(serviceClaims);
  const call = (authorization: string, method = 'ping', params = {}) =>
    request(
      '/mcp?mode=meta',
      {
        'cf-access-jwt-assertion': serviceAssertion,
        authorization,
        cookie,
      },
      JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      withService,
    );
  for (const authorization of ['', 'Bearer mcp_at_test', 'Bearer api_invalid'])
    expect((await call(authorization)).status).toBe(401);

  const role = await metadata<{ createOneRole: { id: string } }>(
    cookie,
    'mutation {createOneRole(createRoleInput: {label: "Personal Agent", canReadAllObjectRecords: true, canUpdateAllObjectRecords: true, canDestroyAllObjectRecords: false}) {id}}',
  );
  const expiresAt = new Date(Date.now() + 86400000).toISOString();
  const key = await metadata<{ createApiKey: { id: string } }>(
    cookie,
    'mutation($input: CreateApiKeyInput!) {createApiKey(input: $input) {id}}',
    {
      input: {
        name: 'Test agent',
        roleId: role.data!.createOneRole.id,
        expiresAt,
      },
    },
  );
  const id = key.data!.createApiKey.id;
  const generated = await metadata<{ generateApiKeyToken: { token: string } }>(
    cookie,
    'mutation($id: UUID!, $expires: String!) {generateApiKeyToken(apiKeyId: $id, expiresAt: $expires) {token}}',
    { id, expires: expiresAt },
  );
  const authorization = `Bearer ${generated.data!.generateApiKeyToken.token}`;
  const blocked = [
    'destroy_one_company',
    'merge_many_companies',
    'destroy_one_attachment',
    'destroy_many_attachments',
    'destroy_one_note_target',
    'destroy_many_note_targets',
    'destroy_one_task_target',
    'destroy_many_task_targets',
  ];
  const response = await call(authorization, 'tools/call', {
    name: 'learn_tools',
    arguments: {
      toolNames: ['create_one_company', ...blocked],
      aspects: ['description'],
    },
  });
  expect(await response.json()).toMatchObject({
    result: {
      structuredContent: {
        tools: [{ name: 'create_one_company' }],
        notFound: blocked,
      },
    },
  });
  const denied = await call(authorization, 'tools/call', {
    name: 'execute_tool',
    arguments: { toolName: 'destroy_many_attachments', arguments: {} },
  });
  expect(await denied.json()).toMatchObject({
    result: { isError: true, content: [{ text: 'Tool is unavailable' }] },
  });
  const created = await call(authorization, 'tools/call', {
    name: 'execute_tool',
    arguments: {
      toolName: 'create_one_company',
      arguments: { name: 'Test Company' },
    },
  });
  expect(await created.json()).toMatchObject({ result: { isError: false } });
  const attachmentId = crypto.randomUUID();
  for (const action of ['create', 'delete', 'restore']) {
    const result = await call(authorization, 'tools/call', {
      name: 'execute_tool',
      arguments: {
        toolName: `${action}_one_attachment`,
        arguments: {
          id: attachmentId,
          ...(action === 'create' ? { name: 'Test attachment' } : {}),
        },
      },
    });
    expect(await result.json()).toMatchObject({
      result: {
        isError: false,
        structuredContent: { record: { id: attachmentId } },
      },
    });
  }
  await metadata(
    cookie,
    'mutation($id: UUID!) {revokeApiKey(input: {id: $id}) {id}}',
    { id },
  );
  expect((await call(authorization)).status).toBe(401);
});
