import { join, relative } from 'node:path';
import { parseArgs } from 'node:util';
import {
  adapt,
  api,
  cache,
  clean,
  classify,
  config,
  digest,
  gitDiff,
  inspect,
  localPath,
  merge,
  read,
  root,
  source,
  targetPath,
  validateRef,
  write,
} from './source.mjs';

const {
  values: { pr, feature, apply },
} = parseArgs({
  options: {
    pr: { type: 'string' },
    feature: { type: 'string' },
    apply: { type: 'boolean' },
  },
});
if (Boolean(pr) === Boolean(feature))
  throw Error('Choose --pr NUMBER or --feature NAME');
let files, ref, base;
if (pr) {
  if (!/^[1-9]\d*$/.test(pr)) throw Error('Expected a PR number');
  const data = await api('pulls/' + pr);
  if (!data.merged_at) throw Error('Only merged pull requests are supported');
  ref = validateRef(data.merge_commit_sha);
  const commit = await api('commits/' + ref);
  base = validateRef(commit.parents[0].sha);
  files = commit.files;
  if (files.length >= 300 || files.length !== data.changed_files)
    throw Error('Incomplete commit, use a pinned feature instead');
} else {
  if (!Object.hasOwn(config.features, feature)) throw Error('Unknown feature');
  const selected = config.features[feature];
  ref = validateRef(selected.ref);
  base = selected.base;
  files = selected.files.map((filename) => ({ filename }));
}
const folder = join(cache, 'review', ref);
const manifestPath = join(root, 'tools/upstream/imports.json');
const manifest = JSON.parse(read(manifestPath) ?? '{}');
const candidates = files.filter((file) =>
  ['candidate', 'adapt', 'graphql'].includes(classify(file)),
);
const planned = new Set(candidates.map((file) => targetPath(file.filename)));
const report = {
  ref,
  manual: files
    .filter((file) => !candidates.includes(file))
    .map((file) => file.filename),
  entries: [],
};
let patch = '';
for (const { filename, status } of candidates) {
  const path = targetPath(filename);
  const current = read(path);
  const incoming = adapt(await source(ref, filename), filename);
  const previous = manifest[filename];
  const baseRef = pr
    ? status === 'added'
      ? undefined
      : base
    : (previous?.ref ?? base);
  const original = baseRef
    ? adapt(await source(baseRef, filename), filename)
    : undefined;
  if (
    previous &&
    previous.ref === baseRef &&
    digest(original) !== previous.sha256
  )
    throw Error('Tracked source differs from the saved base: ' + filename);
  const { text, conflict } = merge(current, original, incoming, folder);
  const proposed = join(folder, localPath(filename));
  write(proposed, text);
  if (text !== current) patch += gitDiff(path, proposed);
  const entry = {
    filename,
    changed: text !== current,
    conflict: !!conflict,
    ...inspect(path, text, planned),
  };
  report.entries.push(entry);
  if (!conflict) manifest[filename] = { ref, sha256: digest(incoming) };
}
write(join(folder, 'changes.diff'), patch);
write(join(folder, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(
  relative(root, folder),
  report.entries.length +
    ' source files, ' +
    report.manual.length +
    ' manual changes',
);
for (const item of report.entries)
  if (
    item.conflict ||
    item.missing.length ||
    item.operations.length ||
    item.graphqlIssues.length
  )
    console.log(
      item.filename,
      item.conflict ? 'CONFLICT' : '',
      item.missing,
      item.operations,
      item.graphqlIssues,
    );
if (apply) {
  if (
    !candidates.length ||
    report.manual.length ||
    report.entries.some(
      (entry) =>
        entry.conflict || entry.missing.length || entry.graphqlIssues.length,
    )
  )
    throw Error(
      'Resolve manual changes, GraphQL issues, missing imports and conflicts before applying. Use a scoped feature definition.',
    );
  if (!clean(manifestPath) || [...planned].some((path) => !clean(path)))
    throw Error('Uncommitted changes in import targets');
  for (const { filename, changed } of report.entries)
    if (changed)
      write(targetPath(filename), read(join(folder, localPath(filename))));
  write(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}
