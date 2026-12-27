import { compareChanges } from './compare.mjs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  api,
  cache,
  classify,
  classifyPort,
  repositoryFor,
  config,
  validateRef,
  write,
  read,
  root,
  source,
  targetPath,
  adapt,
  gitDiff,
  digest,
} from './source.mjs';

const { values } = parseArgs({
  options: {
    port: { type: 'boolean', default: false },
    diff: { type: 'boolean' },
    base: { type: 'string' },
    head: { type: 'string' },
  },
});
if (values.port && values.diff)
  throw Error('Tracked file diffs are only available for Twenty');
const request = (path) => api(path, values.port);
const baseline = values.port ? config.port.baseline : config.baseline;
const branch = values.port ? config.port.branch : 'main';
const output = values.port ? 'port-report' : 'report';
const base = validateRef(values.base ?? baseline);
const head = validateRef(
  values.head ?? (await request('commits/' + branch)).sha,
);
const comparison = await compareChanges(base, head, request);
const summary = {
  repository: repositoryFor(values.port),
  base,
  head,
  commits: comparison.commits,
  truncated: comparison.truncated,
  files: comparison.files.map((file) => ({
    path: file.filename,
    category: values.port ? classifyPort(file) : classify(file),
    status: file.status,
  })),
};
const report = [
  '# ' + summary.repository + ' · ' + head,
  '',
  summary.commits + ' commits since ' + base,
  '',
];
if (summary.truncated)
  report.push(
    'Incomplete file list. Split the comparison with --base and --head before updating the baseline.',
  );
for (const category of [
  'candidate',
  'adapt',
  'graphql',
  'worker',
  'review',
  'skip',
]) {
  const files = summary.files.filter((item) => item.category === category);
  if (!files.length) continue;
  report.push(
    '## ' + category + ' (' + files.length + ')',
    ...files.map(
      (file) => '- ' + file.status + ' ' + JSON.stringify(file.path),
    ),
    '',
  );
}
if (values.diff) {
  const imports = JSON.parse(read(join(root, 'tools/upstream/imports.json')));
  let patch = '';
  report.push('## Tracked files');
  for (const [path, entry] of Object.entries(imports)) {
    const original = adapt(await source(entry.ref, path), path);
    if (digest(original) !== entry.sha256)
      throw Error('Source changed: ' + path);
    const local = targetPath(path);
    const current = read(local);
    report.push(
      '- ' +
        path +
        ' · ' +
        (current === original
          ? 'unchanged'
          : current === undefined
            ? 'missing'
            : 'locally adapted'),
    );
    if (current !== original) {
      const basePath = join(cache, 'original', entry.ref, path);
      write(basePath, original);
      patch += gitDiff(local, basePath);
    }
  }
  write(join(cache, 'local-to-source.diff'), patch);
}
write(join(cache, output + '.json'), JSON.stringify(summary, null, 2) + '\n');
write(join(cache, output + '.md'), report.join('\n') + '\n');
console.log(report.join('\n'));
