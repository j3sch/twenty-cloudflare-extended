import { compareChanges } from './compare.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  adapt,
  classify,
  classifyPort,
  config,
  repositoryFor,
  checkGraphql,
  inspect,
  localPath,
  merge,
  read,
  root,
  validateRef,
} from './source.mjs';

test('limits imports to source files of supported packages', () => {
  const front = 'packages/twenty-front/src/';
  for (const file of [
    '../test.ts',
    '../../.env',
    'a/.git/x.ts',
    'a/.hidden.ts',
    'x.js',
    'a//file.ts',
  ])
    assert.equal(localPath(front + file), undefined);
  assert.throws(() => validateRef('main'));
  assert.equal(
    classify({ filename: front + 'generated-metadata/schema.ts' }),
    'review',
  );
  assert.equal(
    localPath(front + 'modules/a.tsx'),
    'packages/crm-front/src/modules/a.tsx',
  );
  assert.equal(
    classify({ filename: 'packages/twenty-server/src/a.ts' }),
    'worker',
  );
  assert.equal(
    classify({ filename: front + 'a.ts', patch: '+ gql' }),
    'graphql',
  );
  assert.equal(
    classify({ filename: front + 'a.ts', status: 'removed' }),
    'review',
  );
});
test('adapts imports without changing ordinary text and detects missing imports', () => {
  const adapted = adapt(
    "import {x} from 'twenty-ui/icon'; const label='twenty-ui';",
  );
  assert.equal(
    adapted,
    "import {x} from 'crm-ui/icon'; const label='twenty-ui';",
  );
  assert.deepEqual(
    inspect('/tmp/src/a.ts', "import {x} from './not-there';").missing,
    ['./not-there'],
  );
});
test('validates static queries against the Worker contracts', () => {
  const operation = read(
    join(
      root,
      'packages/crm-front/src/modules/settings/roles/graphql/mutations/saveRoleMutation.ts',
    ),
  );
  assert.deepEqual(checkGraphql(operation), []);
  assert.match(
    checkGraphql('gql`query { unknownWorkerField }`')[0],
    /unknownWorkerField/,
  );
  assert.equal(checkGraphql('gql`query { ${fragment} }`').length, 1);
});
test('preserves local edits and marks collisions for review', () => {
  const folder = mkdtempSync(join(tmpdir(), 'crm-merge-'));
  assert.equal(merge('port', undefined, 'added', folder).conflict, true);
  assert.equal(merge('local\n', 'base\n', 'remote\n', folder).conflict, true);
  assert.equal(
    merge('a\nb\nc\nlocal\n', 'a\nb\nc\nd\n', 'new\nb\nc\nd\n', folder).text,
    'new\nb\nc\nlocal\n',
  );
});
test('every side panel opened by a core action is registered', () => {
  const directory = join(root, 'packages/crm-front/src/modules');
  const pages = read(
    join(directory, 'side-panel/constants/SidePanelPagesConfig.tsx'),
  );
  const registered = new Set(
    [...pages.matchAll(/\[\s*SidePanelPages\.(\w+)\s*,/g)].map(
      (match) => match[1],
    ),
  );
  const failures = [];
  for (const path of readdirSync(directory, { recursive: true })) {
    if (
      !/\.tsx?$/.test(path) ||
      /(__tests__|__stories__|\.test\.|\.stories\.|useOpenFrontComponentInSidePanel\.ts$)/.test(
        path,
      )
    )
      continue;
    for (const [, page] of read(join(directory, path)).matchAll(
      /\bpage:\s*SidePanelPages\.(\w+)/g,
    )) {
      if (!registered.has(page)) failures.push({ page, path });
    }
  }
  assert.deepEqual(failures, []);
  for (const name of ['UpdateRecords', 'RecordUpdateForm', 'CommandMenuEdit'])
    assert.ok(registered.has(name));
});
test('core selection and edit commands resolve to components', () => {
  const directory = join(
    root,
    'packages/crm-front/src/modules/command-menu-item',
  );
  const map = read(
    join(
      directory,
      'engine-command/constants/EngineComponentKeyHeadlessComponentMap.tsx',
    ),
  );
  const seed = JSON.parse(
    read(
      join(
        root,
        'packages/crm-worker/src/workspace/seed/standard-metadata.json',
      ),
    ),
  );
  for (const key of [
    'UPDATE_MULTIPLE_RECORDS',
    'MERGE_MULTIPLE_RECORDS',
    'EDIT_RECORD_PAGE_LAYOUT',
  ]) {
    assert.ok(
      seed.tables.commandMenuItem.some(
        (item) => item.engineComponentKey === key && item.isActive,
      ),
      key,
    );
    assert.ok(map.includes('EngineComponentKey.' + key + ']'), key);
  }
});

test('splits capped comparisons and paginates large single commits', async () => {
  const base = '1'.repeat(40),
    middle = '2'.repeat(40),
    head = '3'.repeat(40);
  const files = Array.from({ length: 300 }, (_, index) => ({
    filename: String(index),
  }));
  const result = await compareChanges(base, head, async (path) => {
    if (path === 'commits/' + middle + '?per_page=300&page=1') return { files };
    if (path === 'commits/' + middle + '?per_page=300&page=2')
      return { files: [{ filename: 'overflow' }] };
    if (path.endsWith(middle))
      return {
        status: 'ahead',
        ahead_by: 1,
        commits: [{ sha: middle }],
        files,
      };
    if (path.startsWith('compare/' + middle))
      return {
        status: 'ahead',
        ahead_by: 1,
        commits: [{ sha: head }],
        files: [{ filename: '0', status: 'modified' }],
      };
    return {
      status: 'ahead',
      ahead_by: 2,
      commits: [{ sha: middle }, { sha: head }],
      files,
    };
  });
  assert.equal(result.files.length, 301);
  assert.equal(result.truncated, false);
  assert.equal(result.files[0].status, 'modified');
});

test('keeps Cloudflare reviews separate from Twenty import candidates', () => {
  validateRef(config.baseline);
  validateRef(config.port.baseline);
  assert.equal(repositoryFor(false), 'twentyhq/twenty');
  assert.equal(repositoryFor(true), 'weiguangchao/twenty-cloudflare');
  for (const [filename, category] of [
    ['packages/crm-worker/src/index.ts', 'worker'],
    ['packages/crm-front/src/example.tsx', 'review'],
    ['packages/crm-front/src/locales/de.ts', 'skip'],
    ['packages/crm-front/src/record.graphql', 'graphql'],
    ['.github/workflows/ci-worker.yaml', 'review'],
  ])
    assert.equal(classifyPort({ filename }), category);
});
