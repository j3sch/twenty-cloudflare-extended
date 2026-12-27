import { expect, it } from 'vitest';

import { executeFileOperation } from '@/files/execute-file-operation.util';
import { readFileBudget } from '@/files/file-budget-config.util';
import { reserveFileOperations } from '@/files/file-budget.util';
import { runInNewWorkspace } from '../utils/run-in-new-workspace.util';
import { createRecordIdentity } from '../utils/record-query-test.util';

const DEFAULT_BUDGET = readFileBudget({ FILE_LIMITS_ENABLED: 'true' })!;

it('counts pending files and keeps storage reserved until deletion succeeds', () =>
  runInNewWorkspace(({ storage }, instance) => {
    const identity = createRecordIdentity(instance);
    const workspaceId = crypto.randomUUID();
    const create = (size: number) =>
      storage.transactionSync(() =>
        executeFileOperation(
          storage.sql,
          'create',
          {
            workspaceId,
            size,
            filename: 'photo.png',
            fileFolder: 'CorePicture',
          },
          identity,
          true,
          DEFAULT_BUDGET,
        ),
      );
    expect(() => create(10_000_001)).toThrow('10 MB');
    create(10_000_000);
    storage.sql.exec(
      "UPDATE meta_file SET size = 4990000000, status = 'DELETING' WHERE storageKey IS NOT NULL",
    );
    create(10_000_000);
    expect(() => create(1)).toThrow('5 GB');
    storage.sql.exec("DELETE FROM meta_file WHERE status = 'DELETING'");
    expect(() => create(1)).not.toThrow();
  }));

it('limits new uploads and transfer retries separately and resets at midnight UTC', () =>
  runInNewWorkspace(({ storage: { sql } }) => {
    for (const action of ['create', 'claimUpload'] as const) {
      for (let count = 0; count < 100; count++)
        reserveFileOperations(sql, DEFAULT_BUDGET, action, 0);
      expect(() =>
        reserveFileOperations(sql, DEFAULT_BUDGET, action, 86_399_999),
      ).toThrow('Daily file limit');
      expect(() =>
        reserveFileOperations(sql, DEFAULT_BUDGET, action, 86_400_000),
      ).not.toThrow();
    }
  }));

it('reserves the maximum cost of downloads and SVG completion before R2 access', () =>
  runInNewWorkspace(({ storage: { sql } }) => {
    sql.exec('INSERT INTO sys_fileBudget VALUES (0, 0, 0, 9994)');
    reserveFileOperations(sql, DEFAULT_BUDGET, 'claimCompletion', 0);
    reserveFileOperations(sql, DEFAULT_BUDGET, 'get', 0);
    expect(() =>
      reserveFileOperations(sql, DEFAULT_BUDGET, 'claimUpload', 0),
    ).toThrow('Daily file limit');
    expect(() => reserveFileOperations(sql, DEFAULT_BUDGET, 'get', 0)).toThrow(
      'Daily file limit',
    );
  }));

it('keeps the normal upload and SVG restrictions without recording usage when disabled', () =>
  runInNewWorkspace(({ storage }, instance) => {
    const identity = createRecordIdentity(instance);
    const workspaceId = crypto.randomUUID();
    const create = (size: number, filename: string) =>
      storage.transactionSync(() =>
        executeFileOperation(
          storage.sql,
          'create',
          {
            workspaceId,
            size,
            filename,
            fileFolder: 'CorePicture',
          },
          identity,
          true,
          readFileBudget({ FILE_LIMITS_ENABLED: 'false' }),
        ),
      );
    expect(() => create(10_000_001, 'photo.png')).not.toThrow();
    expect(() => create(10_485_761, 'photo.png')).toThrow(
      'maximum allowed size',
    );
    expect(() => create(2_097_153, 'logo.svg')).toThrow('maximum allowed size');
    expect(
      storage.sql.exec('SELECT * FROM sys_fileBudget').toArray(),
    ).toHaveLength(0);
  }));

it('enforces custom limits, rolls back failed creates and protects SVG expansion', () =>
  runInNewWorkspace(({ storage }, instance) => {
    const budget = readFileBudget({
      FILE_LIMITS_ENABLED: 'true',
      MAX_FILE_SIZE_MB: '1',
      MAX_STORAGE_GB: '2',
      MAX_DAILY_UPLOADS: '2',
      MAX_DAILY_FILE_OPERATIONS: '2',
    });
    const identity = createRecordIdentity(instance);
    const workspaceId = crypto.randomUUID();
    const perform = (operation: string, input: Record<string, unknown>) =>
      storage.transactionSync(() =>
        executeFileOperation(
          storage.sql,
          operation,
          input,
          identity,
          true,
          budget,
        ),
      );
    const create = (size: number) =>
      perform('create', {
        workspaceId,
        size,
        filename: 'logo.svg',
        fileFolder: 'CorePicture',
      });
    expect(() => create(1_000_001)).toThrow('1 MB');
    create(1_000_000);
    const { id } = storage.sql
      .exec<{ id: string }>(
        'SELECT id FROM meta_file WHERE storageKey IS NOT NULL',
      )
      .one();
    storage.sql.exec(
      "UPDATE meta_file SET size = 1000000, status = 'COMPLETING', leaseId = 'lease' WHERE id = ?",
      id,
    );
    expect(() =>
      perform('reserveSvg', { id, leaseId: 'lease', size: 1_000_001 }),
    ).toThrow('1 MB');
    storage.sql.exec('UPDATE meta_file SET size = 2000000000 WHERE id = ?', id);
    expect(() => create(1)).toThrow('2 GB');
    storage.sql.exec('UPDATE meta_file SET size = 1000000 WHERE id = ?', id);
    create(1);
    expect(() => create(1)).toThrow('Daily file limit');
    expect(
      storage.sql
        .exec('SELECT id FROM meta_file WHERE storageKey IS NOT NULL')
        .toArray(),
    ).toHaveLength(2);
    expect(perform('get', { id })).toMatchObject({ id });
    expect(() => perform('get', { id })).toThrow('Daily file limit');
  }));
