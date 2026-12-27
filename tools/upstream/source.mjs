import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  lstatSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { buildSchema, parse, validate } from 'graphql';

export const root = fileURLToPath(new URL('../../', import.meta.url));
export const config = JSON.parse(
  readFileSync(join(root, 'tools/upstream/upstream.config.json'), 'utf8'),
);
export const cache = join(root, '.cache/twenty');
export const digest = (text) => createHash('sha256').update(text).digest('hex');
export const read = (path) =>
  existsSync(path) ? readFileSync(path, 'utf8') : undefined;
export const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
};
export const validateRef = (ref) => {
  if (!/^[a-f0-9]{40}$/.test(ref)) throw Error('Expected a full commit SHA');
  return ref;
};
export const localPath = (path) => {
  if (
    !/^packages\/twenty-(front|ui|shared)\/src\/[\w./-]+\.(ts|tsx)$/.test(
      path,
    ) ||
    path
      .split('/')
      .some(
        (part) =>
          part === '' || part === '.' || part === '..' || part.startsWith('.'),
      )
  )
    return;
  return path.replace('packages/twenty-', 'packages/crm-');
};
export const targetPath = (path) => {
  const local = localPath(path);
  if (!local) throw Error('Unsupported path: ' + path);
  let current = root;
  for (const part of local.split('/')) {
    current = join(current, part);
    if (lstatSync(current, { throwIfNoEntry: false })?.isSymbolicLink())
      throw Error('Symlink: ' + current);
  }
  return current;
};
export const classify = ({ filename, patch = '', status }) => {
  if (/\/(locales|billing|enterprise|translations)\//.test(filename))
    return 'skip';
  if (/\/src\/generated(?:-metadata)?\//.test(filename)) return 'review';
  if (!localPath(filename))
    return filename.startsWith('packages/twenty-server/') ? 'worker' : 'review';
  if (['renamed', 'removed'].includes(status)) return 'review';
  if (/graphql|\.gql\b|\bgql\b|Document\b/i.test(filename + '\n' + patch))
    return 'graphql';
  if (!patch || /twenty-|from ['"]@\/|from ['"]~\//.test(patch)) return 'adapt';
  return 'candidate';
};
export const classifyPort = ({ filename, patch = '' }) => {
  if (/\/(locales|translations)\//.test(filename)) return 'skip';
  if (filename.startsWith('packages/crm-worker/')) return 'worker';
  if (/graphql|\.gql\b|\bgql\b|Document\b/i.test(filename + '\n' + patch))
    return 'graphql';
  return 'review';
};

export const repositoryFor = (port) =>
  port ? 'weiguangchao/twenty-cloudflare' : 'twentyhq/twenty';

export const api = async (path, port = false) => {
  const response = await fetch(
    'https://api.github.com/repos/' + repositoryFor(port) + '/' + path,
    {
      headers: {
        Accept: 'application/vnd.github+json',
        ...(process.env.GITHUB_TOKEN
          ? { Authorization: 'Bearer ' + process.env.GITHUB_TOKEN }
          : {}),
      },
      signal: AbortSignal.timeout(30000),
      redirect: 'error',
    },
  );
  if (!response.ok) throw Error('GitHub ' + response.status + ' for ' + path);
  return response.json();
};
export const source = async (ref, path) => {
  validateRef(ref);
  targetPath(path);
  const file = join(cache, ref, path);
  if (!existsSync(file)) {
    const response = await fetch(
      'https://raw.githubusercontent.com/twentyhq/twenty/' + ref + '/' + path,
      { redirect: 'error', signal: AbortSignal.timeout(30000) },
    );
    if (!response.ok) throw Error('Source ' + response.status + ': ' + path);
    write(file, await response.text());
  }
  return read(file);
};
export const adapt = (text, path) => {
  const renamed = text.replace(
    /((?:from\s*|import\s*\(?\s*|require\s*\(\s*)['"])twenty-(shared|ui|front)(?=\/|['"])/g,
    '$1crm-$2',
  );
  if (path?.endsWith('/shouldDisplayFormMultiEditField.ts'))
    return renamed
      .replace(
        "import { shouldDisplayFormField } from '@/workflow/workflow-steps/workflow-actions/utils/shouldDisplayFormField';",
        "import { isFieldMetadataItemEligibleForRecordForm } from '@/object-record/record-form/utils/isFieldMetadataItemEligibleForRecordForm';",
      )
      .replace(
        "shouldDisplayFormField({ fieldMetadataItem, actionType: 'UPDATE_RECORD' })",
        'isFieldMetadataItemEligibleForRecordForm(fieldMetadataItem)',
      );
  return renamed;
};
export const merge = (current, base, incoming, folder) => {
  if (
    (current === undefined && base === undefined) ||
    current === base ||
    current === incoming
  )
    return { text: incoming };
  if (base === undefined || current === undefined)
    return { conflict: true, text: incoming };
  if (base === incoming) return { text: current };
  const paths = [current, base, incoming].map((text, index) => {
    const file = join(folder, 'input-' + index);
    write(file, text);
    return file;
  });
  const result = spawnSync(
    'git',
    [
      'merge-file',
      '-p',
      '-L',
      'port',
      '-L',
      'base',
      '-L',
      'upstream',
      ...paths,
    ],
    { encoding: 'utf8' },
  );
  if (result.error || result.status === null || result.status > 127)
    throw result.error ?? Error(result.stderr);
  return { conflict: result.status !== 0, text: result.stdout };
};
let schemas;
export const checkGraphql = (text) => {
  const issues = [];
  for (const [, body] of text.matchAll(/\bgql\s*`([^`]*)`/g)) {
    if (body.includes('${')) {
      issues.push('Dynamic GraphQL document requires codegen and review');
      continue;
    }
    schemas ??= ['metadata-schema', 'worker-core-schema'].map((name) =>
      buildSchema(
        read(join(root, 'packages/crm-worker/contract', name + '.graphql')),
      ),
    );
    try {
      const document = parse(body);
      const failures = schemas
        .map((schema) => validate(schema, document))
        .sort((left, right) => left.length - right.length);
      issues.push(...failures[0].map((error) => error.message));
    } catch (error) {
      issues.push(error.message);
    }
  }
  return issues;
};
export const inspect = (path, text, planned = new Set()) => {
  const missing = [],
    operations = [];
  const base = path.split('/src/')[0] + '/src';
  for (const { fileName } of ts.preProcessFile(text, true, true)
    .importedFiles) {
    const target = fileName.startsWith('@/')
      ? base +
        (base.includes('crm-front') ? '/modules/' : '/') +
        fileName.slice(2)
      : fileName.startsWith('~/')
        ? base + '/' + fileName.slice(2)
        : fileName.startsWith('.')
          ? resolve(dirname(path), fileName)
          : null;
    if (
      target &&
      !['', '.ts', '.tsx', '/index.ts', '/index.tsx'].some(
        (ext) => planned.has(target + ext) || existsSync(target + ext),
      )
    )
      missing.push(fileName);
    if (
      !target &&
      !fileName.startsWith('node:') &&
      !existsSync(
        join(
          root,
          'node_modules',
          fileName
            .split('/')
            .slice(0, fileName.startsWith('@') ? 2 : 1)
            .join('/'),
        ),
      )
    )
      missing.push(fileName);
  }
  for (const match of text.matchAll(
    /\b(query|mutation|subscription)\s+(\w+)|\b(\w+Document)\b/g,
  ))
    operations.push(match[2] ?? match[3]);
  return {
    missing: [...new Set(missing)],
    operations: [...new Set(operations)],
    graphqlIssues: checkGraphql(text),
  };
};
export const gitDiff = (path, proposed) => {
  const diff = spawnSync(
    'git',
    [
      'diff',
      '--no-index',
      '--',
      existsSync(path) ? path : '/dev/null',
      proposed,
    ],
    { encoding: 'utf8' },
  );
  if (diff.status !== 0 && diff.status !== 1) throw Error(diff.stderr);
  return diff.stdout
    .replaceAll(proposed, '/' + relative(root, path))
    .replaceAll(path, '/' + relative(root, path));
};
export const clean = (path) =>
  !existsSync(dirname(path)) ||
  !execFileSync('git', ['status', '--porcelain', '--', path], {
    cwd: root,
    encoding: 'utf8',
  }).trim();
