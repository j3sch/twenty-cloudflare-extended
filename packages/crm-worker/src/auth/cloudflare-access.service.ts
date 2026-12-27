import { createRemoteJWKSet, customFetch, jwtVerify } from 'jose';

import { normalizeEmail } from '@/auth/credentials.service';
import { authenticateRequest, createSession } from '@/auth/session.service';
import { ensureOwnerWorkspace } from '@/auth/workspace-lifecycle.service';
import { getApiKeyBearer } from '@/integrations/authenticate-record-request.util';
import { createMetadataContext } from '@/metadata-api/create-metadata-context.util';

const keySets = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

const denied = (status: number) =>
  new Response(null, { status, headers: { 'cache-control': 'no-store' } });

export const verifyCloudflareAccess = async (request: Request, env: Env) => {
  const {
    ACCESS_TEAM_DOMAIN: domain,
    ACCESS_AUD: audience,
    ACCESS_OWNER_EMAIL: owner,
  } = env;
  if (
    env.AUTH_MODE !== 'cloudflare-access' ||
    !domain ||
    !/^[a-z0-9-]+\.cloudflareaccess\.com$/.test(domain) ||
    !audience ||
    !owner
  )
    return denied(503);

  const assertion = request.headers.get('cf-access-jwt-assertion');
  if (!assertion || assertion.length > 16_384) return denied(401);

  const issuer = `https://${domain}`;
  let keys = keySets.get(issuer);
  if (!keys) {
    keys = createRemoteJWKSet(new URL('/cdn-cgi/access/certs', issuer), {
      [customFetch]: (...parameters) => fetch(...parameters),
      timeoutDuration: 5000,
    });
    keySets.set(issuer, keys);
  }

  try {
    const { payload } = await jwtVerify(assertion, keys, {
      issuer,
      audience,
      algorithms: ['RS256'],
      requiredClaims: ['exp', 'iat', 'sub'],
    });
    if (payload.type !== 'app' || typeof payload.sub !== 'string')
      return denied(403);

    if (payload.sub === '' || payload.common_name !== undefined) {
      if (
        payload.sub !== '' ||
        payload.email !== undefined ||
        !env.ACCESS_MCP_CLIENT_ID ||
        payload.common_name !== env.ACCESS_MCP_CLIENT_ID ||
        request.method !== 'POST' ||
        new URL(request.url).pathname !== '/mcp'
      )
        return denied(403);
      // Only the API key branch may authenticate this request, never an owner session.
      if (!getApiKeyBearer(request)) return denied(401);
      return;
    }

    if (
      typeof payload.email !== 'string' ||
      normalizeEmail(payload.email) !== normalizeEmail(owner)
    )
      return denied(403);
  } catch {
    return denied(401);
  }
};

export const startAccessSession = async (request: Request, env: Env) => {
  if (
    request.headers.get('origin') !== new URL(request.url).origin ||
    request.headers.get('x-crm-session-cookie') !== '1' ||
    request.headers.has('authorization')
  )
    return denied(403);

  const email = normalizeEmail(env.ACCESS_OWNER_EMAIL!);
  const headers = new Headers({ 'cache-control': 'no-store' });
  const context = createMetadataContext(env, request, headers);
  let user = await context.store.userByEmail(email);
  if (!user) {
    const now = new Date().toISOString();
    // Changing the allowlist must never create a second owner.
    await env.CORE_DB.prepare(
      `INSERT INTO "user" ("id", "email", "passwordHash", "isEmailVerified", "createdAt", "updatedAt")
       SELECT ?, ?, '', 1, ?, ? WHERE NOT EXISTS (SELECT 1 FROM "user")`,
    )
      .bind(crypto.randomUUID(), email, now, now)
      .run();
    user = await context.store.userByEmail(email);
  }
  if (!user || user.disabled || !user.isEmailVerified) return denied(403);

  const workspace = await ensureOwnerWorkspace(context, user.id);
  const membership = await context.store.membership(user.id, workspace.id);
  if (!membership) return denied(403);

  const session = await authenticateRequest(request, env).catch(() => null);
  if (session?.userWorkspaceId !== membership.id) {
    await createSession(
      env,
      request,
      headers,
      user.id,
      membership.id,
      workspace.id,
      'cloudflare-access',
    );
  }
  return new Response(null, { status: 204, headers });
};
