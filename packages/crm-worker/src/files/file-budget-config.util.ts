const DEFAULT_LIMITS = {
  MAX_FILE_SIZE_MB: 10,
  MAX_STORAGE_GB: 5,
  MAX_DAILY_UPLOADS: 100,
  MAX_DAILY_FILE_OPERATIONS: 10_000,
};

export const FILE_BUDGET_KEYS = [
  'FILE_LIMITS_ENABLED',
  ...Object.keys(DEFAULT_LIMITS),
];

type LimitKey = keyof typeof DEFAULT_LIMITS;
type FileBudgetEnvironment = Partial<
  Record<LimitKey | 'FILE_LIMITS_ENABLED', string>
>;

export const readFileBudget = (settings: FileBudgetEnvironment) => {
  const enabled = settings.FILE_LIMITS_ENABLED ?? 'false';
  if (enabled === 'false') return undefined;
  if (enabled !== 'true')
    throw new Error('FILE_LIMITS_ENABLED must be true or false');

  const limit = (key: LimitKey, multiplier = 1) => {
    const raw = settings[key];
    if (raw === undefined) return DEFAULT_LIMITS[key];
    if (
      typeof raw !== 'string' ||
      !/^[1-9][0-9]*$/.test(raw) ||
      !Number.isSafeInteger(Number(raw) * multiplier)
    )
      throw new Error(
        `Invalid ${key}. Expected a positive whole number in range`,
      );
    return Number(raw);
  };

  return {
    maxFileMegabytes: limit('MAX_FILE_SIZE_MB', 1_000_000),
    maxStorageGigabytes: limit('MAX_STORAGE_GB', 1_000_000_000),
    maxDailyUploads: limit('MAX_DAILY_UPLOADS'),
    maxDailyOperations: limit('MAX_DAILY_FILE_OPERATIONS'),
  };
};

export type FileBudget = NonNullable<ReturnType<typeof readFileBudget>>;
