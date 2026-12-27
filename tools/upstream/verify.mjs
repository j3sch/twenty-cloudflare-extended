import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { read, root, inspect, targetPath, validateRef } from './source.mjs';

const imports = JSON.parse(read(join(root, 'tools/upstream/imports.json')));
for (const [path, entry] of Object.entries(imports)) {
  validateRef(entry.ref);
  const local = targetPath(path);
  const body = read(local);
  if (!body || !/^[0-9a-f]{64}$/.test(entry.sha256))
    throw Error('Invalid tracked file: ' + path);
  const { missing, graphqlIssues } = inspect(local, body);
  if (graphqlIssues.length)
    throw Error('GraphQL issues in ' + path + ': ' + graphqlIssues.join(', '));
  if (missing.length)
    throw Error('Missing imports in ' + path + ': ' + missing.join(', '));
}
const run = (program, args, cwd = root) =>
  execFileSync(program, args, { cwd, stdio: 'inherit' });
run(process.execPath, ['--test', 'tools/upstream/source.test.mjs']);
run('git', ['diff', '--check']);
run('git', ['diff', '--cached', '--check']);
if (!process.argv.includes('--quick')) {
  const binary = (name) => join(root, 'node_modules/.bin', name);
  run(binary('nx'), ['build', 'crm-shared', '--skip-nx-cache']);
  for (const name of ['crm-front', 'crm-worker'])
    run(
      binary('tsgo'),
      ['-p', 'tsconfig.json', '--noEmit'],
      join(root, 'packages', name),
    );
  run(binary('jest'), [
    '--config=packages/crm-front/jest.config.mjs',
    '--runInBand',
    'record-update-multiple|useSaveDraftRoleToDB|buildUpdateInputsFromDraft',
  ]);
  run(
    binary('vitest'),
    [
      'run',
      '--maxWorkers=2',
      '--testTimeout=30000',
      '--hookTimeout=60000',
      'test/metadata-api/frontend-coverage.spec.ts',
      'test/metadata-api/metadata-writes.spec.ts',
    ],
    join(root, 'packages/crm-worker'),
  );
}
