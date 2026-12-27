# Twenty Cloudflare Extended

This community fork builds on [weiguangchao/twenty-cloudflare](https://github.com/weiguangchao/twenty-cloudflare) and [Twenty](https://github.com/twentyhq/twenty). The changes below were made in December 2026. The project retains the [AGPL-3.0 license](LICENSE).

- Edit one or several records, confirm changes and keep relation filters and currency values in sync.
- Save record layouts across an object, configure widget views and adjust column widths.
- Manage roles and navigation. Use [MCP tools](packages/crm-worker/MCP.md) for layouts, shared views and the data model. Model and view changes require a preview and confirmation.
- [Compare both upstream projects](tools/upstream/README.md) and preview selected Twenty frontend changes locally.

**Deployment model** — Local development uses the standard CRM login. The production template is designed for one owner using Cloudflare Access. Start with an empty database and a dedicated private R2 bucket. Review the [setup guide in German](packages/crm-worker/PERSONAL_DEPLOYMENT.md) before provisioning. GitHub workflows perform checks and generate reports only.

## Optional Storage & Cost Controls

The Worker can limit file size, storage and daily activity per workspace. Limits are off by default for local development and `dev`. The single-owner `production` template enables them. Set `FILE_LIMITS_ENABLED=false` to disable the extra quotas without changing authentication. File validation and private bucket checks still apply.

See [file budget settings](packages/crm-worker/OPERATIONS.md#optional-storage--cost-controls) for the five variables, defaults and accounting rules. These limits cannot cap the bill for a Cloudflare account.

## Architecture

A CRM that runs on Cloudflare Workers. The React frontend and GraphQL APIs share one origin; workspace records and metadata live in a SQLite Durable Object, instance accounts and sessions in D1, and uploaded files in R2. Queues deliver background file cleanup, email and webhook jobs.

Core CRM includes people, companies, opportunities, tasks, notes, custom objects and fields, table and Kanban views, record layouts, search, CSV import/export, files, roles and permissions, invitations and realtime updates. Optional email delivery, REST/API keys, webhooks and Google/Microsoft login are implemented; provider setup is described in [INTEGRATIONS.md](packages/crm-worker/INTEGRATIONS.md).

The [MCP server](packages/crm-worker/MCP.md) exposes permission-aware CRM tools over stateless Streamable HTTP. `/mcp/v1` supports user OAuth authorization, token renewal and revocation; `/mcp` accepts existing API keys and sessions. Add `?mode=meta` for compact tool discovery.

The application platform, SDK/CLI, workflow/AI, billing, email/calendar synchronization and the old container backend are not included.

## Local development

Use Node 26 and the repository's Yarn 4 release:

```bash
node .yarn/releases/yarn-4.18.1.cjs install --immutable
bash packages/crm-utils/setup-dev-env.sh
node .yarn/releases/yarn-4.18.1.cjs start
```

Open http://localhost:3000 and create the first account and workspace. Development uses local D1, R2, Queues and Durable Objects through Wrangler; PostgreSQL, Redis and Docker are unnecessary. For frontend hot reload, run `node .yarn/releases/yarn-4.18.1.cjs start:front` in another terminal and open http://localhost:3001.

## Packages

| Package | Purpose |
| --- | --- |
| `crm-worker` | Worker APIs, D1 migrations, workspace Durable Objects and operations |
| `crm-front` | CRM interface |
| `crm-shared` / `crm-ui` | Shared domain utilities and UI components |
| `crm-emails` | Email templates |
| `crm-e2e-testing` | Playwright tests against an isolated local Worker |
| `crm-utils` / `crm-oxlint-rules` | Development and repository tooling |

## Verification

```bash
node .yarn/releases/yarn-4.18.1.cjs nx build crm-shared --skip-nx-cache
node .yarn/releases/yarn-4.18.1.cjs nx build crm-emails
node .yarn/releases/yarn-4.18.1.cjs nx build crm-front
cd packages/crm-worker
npx tsgo -p tsconfig.json --noEmit
npx vitest run --maxWorkers=2 --testTimeout=30000 --hookTimeout=60000
node scripts/export-schemas.mjs
cd ../crm-front
npx tsgo -p tsconfig.json --noEmit
npx graphql-codegen --config codegen.cjs
npx graphql-codegen --config codegen-metadata.cjs
cd ../crm-e2e-testing
npx playwright install chromium
npx playwright test
```

Playwright creates temporary local storage and starts its own Worker on port 3030. It creates a workspace through the UI and removes the temporary storage when it exits.

## Deployment and recovery

Review resource names in `packages/crm-worker/wrangler.jsonc` first. Provisioning can reuse existing resources with matching names. Account-specific bindings and secrets stay in ignored files. Keep them out of patches, logs and support requests. Resource provisioning, secrets, deployment, logs and recovery are documented in [OPERATIONS.md](packages/crm-worker/OPERATIONS.md). The original port’s migration notes are in [CLOUDFLARE_MIGRATION.md](CLOUDFLARE_MIGRATION.md).

CRM is a modified version of the open-source Twenty CRM and is licensed under [AGPL-3.0](LICENSE).
