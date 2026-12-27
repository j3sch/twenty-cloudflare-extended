import { ApiPath } from 'crm-shared/types';
import { describe, expect, it } from 'vitest';

import wranglerConfigSource from '../wrangler.jsonc?raw';

const parseJsonc = (source: string) =>
  JSON.parse(source.replace(/^\s*\/\/.*$/gm, '').replace(/,(\s*[}\]])/g, '$1'));

describe('wrangler.jsonc', () => {
  it('protects the entire production origin including static assets', () => {
    const { production } = parseJsonc(wranglerConfigSource).env;
    expect(production).toMatchObject({
      vars: { AUTH_MODE: 'cloudflare-access' },
      preview_urls: false,
      assets: { run_worker_first: true, binding: 'ASSETS' },
      secrets: {
        required: expect.arrayContaining([
          'APP_SECRET',
          'ACCESS_TEAM_DOMAIN',
          'ACCESS_AUD',
          'ACCESS_OWNER_EMAIL',
        ]),
      },
    });
  });

  it('runs the Worker first for exactly the ApiPath prefixes', () => {
    const wranglerConfig = parseJsonc(wranglerConfigSource);
    const expectedPatterns = Object.values(ApiPath).flatMap((apiPath) => [
      `/${apiPath}`,
      `/${apiPath}/*`,
    ]);

    expect([...wranglerConfig.assets.run_worker_first].sort()).toEqual(
      expectedPatterns.sort(),
    );
  });
});
