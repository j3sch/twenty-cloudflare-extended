import {
  FILE_BUDGET_KEYS,
  readFileBudget,
} from '../src/files/file-budget-config.util.ts';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const workerDirectory = fileURLToPath(new URL('../', import.meta.url));
export const readConfig = async () =>
  JSON.parse(
    (await readFile(new URL('../wrangler.jsonc', import.meta.url), 'utf8'))
      .replace(/^\s*\/\/.*$/gm, '')
      .replace(/,(\s*[}\]])/g, '$1'),
  );

export const bindDatabase = (config, environment, binding, accountId) => {
  const database = config.env[environment].d1_databases[0];
  if (
    !accountId ||
    binding.accountId !== accountId ||
    database.database_name !== binding.name ||
    !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(binding.id) ||
    binding.id.startsWith('00000000-')
  )
    throw new Error(
      'D1 binding mismatch. Run scripts/provision.mjs for this account and environment',
    );
  database.database_id = binding.id;
  return config;
};

export const configureFileBudget = (config, environment, settings) => {
  const variables = { ...config.env[environment].vars };
  for (const key of FILE_BUDGET_KEYS) {
    if (settings[key] !== undefined) variables[key] = settings[key];
  }
  readFileBudget(variables);
  config.env[environment].vars = variables;
};
