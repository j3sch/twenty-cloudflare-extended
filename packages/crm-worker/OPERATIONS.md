# Worker operations

Use Node 26 and run commands here unless a different directory is shown. Initial acceptance targets workers.dev; no custom domain or DNS changes are needed. `wrangler.jsonc` has isolated `dev` and `production` resources. No region is pinned by these scripts.

For single-owner production, follow [the Cloudflare Access setup](PERSONAL_DEPLOYMENT.md) first.

## Provision and deploy

Provide `CLOUDFLARE_API_TOKEN` through a secret store and select `CLOUDFLARE_ACCOUNT_ID`. The token needs Workers Scripts, D1, R2, Queues and account read access. Never put the token in a tracked file or shell history.

```bash
node scripts/provision.mjs production
# From the repository root:
node .yarn/releases/yarn-4.18.1.cjs nx build crm-worker
# Back in this directory:
node scripts/deploy.mjs production
```

Provisioning reuses resources with the configured names, creates missing ones, and records the D1 binding in the ignored .wrangler directory. It does not enable paid services or change existing DNS. If the account has no workers.dev subdomain, configure one in the Cloudflare dashboard first.

Deployment creates stable random `APP_SECRET` and `OPERATIONS_TOKEN` values and stores them in the ignored, mode-0600 `.wrangler/secrets.production.json`. It applies D1 migrations and deploys the Worker with its secrets. Keep an encrypted operator copy outside this checkout before removing local state; rotating `APP_SECRET` invalidates session and file tokens. CI requires stable `APP_SECRET` and `OPERATIONS_TOKEN` secrets from its environment and refuses to generate replacements.

Production requires ACCESS_TEAM_DOMAIN, ACCESS_AUD and ACCESS_OWNER_EMAIL in addition to the deployment credentials. Provide them locally as documented in the setup guide. Provision the binding before deploying. Only the standard development mode supports the other login providers in INTEGRATIONS.md.

To add a custom hostname later, add its Worker route/domain, redeploy, and use that origin for the single workspace. Do not change an existing workspace origin without a migration.

## Optional Storage & Cost Controls

File budgets are independent of `AUTH_MODE`. An absent switch means off. The local and `dev` configurations explicitly disable budgets. The single-owner `production` template explicitly enables them to preserve existing limits on upgrade.

| Worker variable | Default when enabled | Meaning |
| --- | --- | --- |
| `FILE_LIMITS_ENABLED` | `true` in the personal template | Use the string `true` or `false`. |
| `MAX_FILE_SIZE_MB` | 10 | Decimal MB per file, including expansion during SVG sanitization |
| `MAX_STORAGE_GB` | 5 | Decimal GB per workspace, including pending files and outstanding deletions |
| `MAX_DAILY_UPLOADS` | 100 | Separate daily allowances for upload creation and transfer attempts |
| `MAX_DAILY_FILE_OPERATIONS` | 10000 | Daily units for file operations, including retries |

For scripted deployment, pass the desired values in the environment used by `scripts/deploy.mjs`. The personal template uses `.wrangler/production.env`. The script copies only these five settings into the selected environment's local Wrangler configuration. For direct Wrangler use, set strings in `vars` for the target environment. Redeploy to apply changes.

For example, to allow 20 GB per workspace while retaining the other defaults, set these values in an environment file and omit the other three numeric settings.

```dotenv
FILE_LIMITS_ENABLED=true
MAX_STORAGE_GB=20
```

When enabled, limits must be positive whole numbers. The provisioning and deployment scripts validate them before contacting Cloudflare. The workspace Durable Object validates them at startup. Set `FILE_LIMITS_ENABLED=false` to ignore numeric settings and skip new budget reservations. This keeps existing files and counters intact. Re-enabling includes all existing files and resumes any recorded usage for the same UTC day.

A transfer reserves one unit, completion reserves four and a file read reserves two. The counters reset at midnight UTC. These conservative estimates cover the CRM's file paths only. Other applications, direct bucket access and other Cloudflare products can still incur charges. File type checks, the 100 MB general upload ceiling, stricter picture and SVG limits, permissions and private bucket checks apply even when budgeting is disabled.

## Isolated test deployment

Playwright starts a local Worker with its own storage on port 3030. It can run without any Cloudflare account credentials. Finish the frontend build before starting it.

The optional remote `dev` environment uses separate D1, R2, Queue, rate limiter and Durable Object resources. It has no public URL, preview URL or cron schedule. Use a shell with only the Cloudflare deployment credentials and dedicated dev secrets. Keep the production environment file out of this shell.

```bash
node scripts/provision.mjs dev
node scripts/deploy.mjs dev
```

Provisioning requires a free D1 slot. Leave the placeholder binding in place if the account is full. Use local tests until a dedicated database is available. Remote functional tests require a private service binding or protected route.

The public workflows only validate code and generate reports. Use the private environment file for operator deployments. The generated `wrangler.<environment>.local.jsonc` stays on this machine. Use it with --config for direct remote Wrangler commands.

## Logs and capacity

Workers Logs are enabled with full sampling. HTTP responses carry `x-request-id`; request, metadata and record logs include the request ID, operation, workspace or Durable Object ID, duration and error code where available. No request bodies, query variables, credentials or URL query strings are logged. Queue failures emit `queue_delivery_failed`; delivery retries remain bounded by the queue/outbox policies.

Every workspace alarm logs `sql.databaseSize` at least daily. `workspace_capacity_alert` is emitted at 90% of a conservative 1,000,000,000-byte limit. Route this event and repeated `INTERNAL_SERVER_ERROR`, `GRAPHQL_ERROR`, or queue failure events to the account's log alert destination. Investigate growth and archive records before the object reaches its storage limit. Logs provide the alert signal; an external notification destination must be configured in the account.

## Maintenance and recovery

D1 Time Travel is always enabled: Workers Paid retains 30 days and Workers Free 7 days. SQLite Durable Objects support recovery bookmarks within 30 days. Recover D1 and the affected workspace objects to a coordinated point; restoring only one can leave memberships, files and jobs inconsistent.

1. Pause users and integrations. Set `MAINTENANCE_MODE` to `"true"` for the selected environment and redeploy. APIs return 503; queues retry and alarms defer. Allow in-flight requests to finish before taking recovery actions.
2. Record current D1 and DO bookmarks, workspace IDs and the intended timestamp. Preserve R2 objects; storage recovery does not recreate deleted file blobs or undo external emails/webhooks.
3. Get a D1 bookmark and restore using Wrangler:

   ```bash
   npx wrangler d1 time-travel info CORE_DB --config wrangler.production.local.jsonc --env production --json
   npx wrangler d1 time-travel restore CORE_DB --config wrangler.production.local.jsonc --env production --bookmark <bookmark> --json
   ```

4. Call `POST /cloudflare/operations` with `Authorization: Bearer <OPERATIONS_TOKEN>`. Use an operator script with the token in memory; do not paste it into command history. JSON requests use `workspaceId` and one action: `snapshot`, `prepare-restore` with `bookmark`, or `restart`. `prepare-restore` returns an `undoBookmark`; save it before restarting. Restart aborts its own RPC connection, so verify the subsequent snapshot/readback rather than treating the interrupted response as failure.
5. Check restored metadata, records, role membership, files and pending jobs. Resume only after readback is correct. For rollback, restore the saved undo bookmarks.
6. Set maintenance mode to `"false"`, redeploy, and validate a core read/write operation and queue delivery.

The operator endpoint is disabled without its separate token, accepts no session-cookie authentication, and never accepts arbitrary SQL. Mutating recovery operations require maintenance mode; only isolated `recovery-drill-<uuid>` objects are exempt.

## Recovery drill

Run the drill on the deployed Worker with its operator secret available locally:

```bash
WORKER_URL=https://<worker>.<subdomain>.workers.dev node scripts/restore-drill.mjs production
```

It writes `before`/`after` markers to an isolated DO and a newly created disposable D1 database, restores each to the saved bookmark, checks `before`, deletes the drill resources, and writes a report under `.wrangler/restore-drill-*.json`. Commit a redacted result to DEPLOYMENT.md after a successful remote run. Local workerd tests validate the API guards; they do not prove remote point-in-time recovery.

For retention beyond 30 days, coordinated encrypted exports of D1, workspace SQL/metadata and R2 blobs are needed. CSV exports are not a full recovery backup. This deployment currently uses platform recovery; add off-platform archival exports when a longer retention or account-loss recovery requirement is established. R2 alone shares the same account failure boundary.

Sources: [DO storage/PITR](https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/), [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/), [DO placement](https://developers.cloudflare.com/durable-objects/reference/data-location/).
