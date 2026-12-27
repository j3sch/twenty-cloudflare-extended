import { expect, it } from 'vitest';

import { executeFileOperation } from '@/files/execute-file-operation.util';
import { reserveFileOperations } from '@/files/personal-file-budget.util';
import { runInNewWorkspace } from '../utils/run-in-new-workspace.util';
import { createRecordIdentity } from '../utils/record-query-test.util';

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
          true,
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
        reserveFileOperations(sql, action, 0);
      expect(() => reserveFileOperations(sql, action, 86_399_999)).toThrow(
        'Daily file limit',
      );
      expect(() =>
        reserveFileOperations(sql, action, 86_400_000),
      ).not.toThrow();
    }
  }));

it('reserves the maximum cost of downloads and SVG completion before R2 access', () =>
  runInNewWorkspace(({ storage: { sql } }) => {
    sql.exec('INSERT INTO sys_fileBudget VALUES (0, 0, 0, 9994)');
    reserveFileOperations(sql, 'claimCompletion', 0);
    reserveFileOperations(sql, 'get', 0);
    expect(() => reserveFileOperations(sql, 'claimUpload', 0)).toThrow(
      'Daily file limit',
    );
    expect(() => reserveFileOperations(sql, 'get', 0)).toThrow(
      'Daily file limit',
    );
  }));
