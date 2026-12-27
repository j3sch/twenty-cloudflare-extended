import { type FileBudget } from '@/files/file-budget-config.util';
import { apiError } from '@/shared/errors/api-error.util';

export const reserveFileSpace = (
  sql: SqlStorage,
  budget: FileBudget,
  size: number,
  reserved = 0,
) => {
  if (size > budget.maxFileMegabytes * 1_000_000)
    throw apiError(
      `File exceeds ${budget.maxFileMegabytes} MB`,
      'BAD_USER_INPUT',
      'FILE_TOO_LARGE',
    );
  // Pending transfers and failed deletes still occupy their reservations.
  const { bytes } = sql
    .exec<{
      bytes: number;
    }>(
      'SELECT COALESCE(SUM(MAX("declaredSize", "size")), 0) AS bytes FROM "meta_file" WHERE "storageKey" IS NOT NULL',
    )
    .one();
  if (bytes + size - reserved > budget.maxStorageGigabytes * 1_000_000_000)
    throw apiError(
      `File storage exceeds ${budget.maxStorageGigabytes} GB`,
      'BAD_USER_INPUT',
      'FILE_STORAGE_FULL',
    );
};

export const reserveFileOperations = (
  sql: SqlStorage,
  budget: FileBudget,
  operation: 'create' | 'claimUpload' | 'claimCompletion' | 'get',
  now = Date.now(),
) => {
  // Reserve the worst case before leaving the transaction, including SVG rewriting.
  const operations = { create: 0, claimUpload: 1, claimCompletion: 4, get: 2 }[
    operation
  ];
  const day = Math.floor(now / 86_400_000);
  const usage = sql
    .exec<{
      uploads: number;
      transfers: number;
      operations: number;
    }>(
      'SELECT uploads, transfers, operations FROM sys_fileBudget WHERE day = ?',
      day,
    )
    .toArray()[0] ?? { uploads: 0, transfers: 0, operations: 0 };
  if (operation === 'create') usage.uploads++;
  if (operation === 'claimUpload') usage.transfers++;
  usage.operations += operations;
  if (
    (operation === 'create' && usage.uploads > budget.maxDailyUploads) ||
    (operation === 'claimUpload' && usage.transfers > budget.maxDailyUploads) ||
    usage.operations > budget.maxDailyOperations
  )
    throw apiError(
      'Daily file limit reached. Try again after midnight UTC.',
      'RATE_LIMITED',
    );
  sql.exec(
    'INSERT OR REPLACE INTO sys_fileBudget (day, uploads, transfers, operations) VALUES (?, ?, ?, ?)',
    day,
    usage.uploads,
    usage.transfers,
    usage.operations,
  );
};
