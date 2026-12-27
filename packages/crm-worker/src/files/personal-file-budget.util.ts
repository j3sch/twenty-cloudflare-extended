import { apiError } from '@/shared/errors/api-error.util';

const MAX_FILE_BYTES = 10_000_000;
const MAX_STORAGE_BYTES = 5_000_000_000;
const MAX_DAILY_UPLOADS = 100;
const MAX_DAILY_OPERATIONS = 10_000;

export const reserveFileSpace = (
  sql: SqlStorage,
  size: number,
  reserved = 0,
) => {
  if (size > MAX_FILE_BYTES)
    throw apiError('File exceeds 10 MB', 'BAD_USER_INPUT', 'FILE_TOO_LARGE');
  // Pending transfers and failed deletes still occupy their reservations.
  const { bytes } = sql
    .exec<{
      bytes: number;
    }>(
      'SELECT COALESCE(SUM(MAX("declaredSize", "size")), 0) AS bytes FROM "meta_file" WHERE "storageKey" IS NOT NULL',
    )
    .one();
  if (bytes + size - reserved > MAX_STORAGE_BYTES)
    throw apiError(
      'File storage exceeds 5 GB',
      'BAD_USER_INPUT',
      'FILE_STORAGE_FULL',
    );
};

export const reserveFileOperations = (
  sql: SqlStorage,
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
    usage.uploads > MAX_DAILY_UPLOADS ||
    usage.transfers > MAX_DAILY_UPLOADS ||
    usage.operations > MAX_DAILY_OPERATIONS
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
