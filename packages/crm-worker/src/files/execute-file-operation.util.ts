import { type FileBudget } from '@/files/file-budget-config.util';
import {
  reserveFileSpace,
  reserveFileOperations,
} from '@/files/file-budget.util';
import { apiError } from '@/shared/errors/api-error.util';
import { WorkspaceFileStore } from '@/files/workspace-file-store';
import { type RecordQueryIdentity } from '@/workspace/record-api/types/record-query.type';

export const executeFileOperation = (
  sql: SqlStorage,
  operation: string,
  input: Record<string, unknown>,
  identity?: RecordQueryIdentity,
  onboarding = false,
  budget?: FileBudget,
) => {
  const store = new WorkspaceFileStore(sql);
  const id = String(input.id);
  switch (operation) {
    case 'create': {
      if (!identity) throw apiError('Permission denied', 'FORBIDDEN');
      const file = store.create(input, identity, onboarding);
      if (budget) {
        reserveFileSpace(sql, budget, file.declaredSize, file.declaredSize);
        reserveFileOperations(sql, budget, operation);
      }
      return file;
    }
    case 'reserveSvg': {
      const file = store.require(id);
      if (file.status !== 'COMPLETING' || file.leaseId !== input.leaseId)
        throw apiError('File transfer lease lost', 'CONFLICT');
      const size = Number(input.size);
      if (!Number.isSafeInteger(size) || size <= 0)
        throw apiError('Invalid file size');
      if (budget && size > file.size) {
        reserveFileSpace(sql, budget, size, file.size);
        sql.exec('UPDATE meta_file SET size = ? WHERE id = ?', size, id);
      }
      return null;
    }
    case 'get':
      if (budget) reserveFileOperations(sql, budget, operation);
      return store.find(id) ?? null;
    case 'claimUpload':
      if (budget) reserveFileOperations(sql, budget, operation);
      return store.claim(id, 'upload');
    case 'claimCompletion': {
      const file = store.claim(
        id,
        'complete',
        identity,
        String(input.purpose),
        onboarding,
      );
      if (budget && file.status !== 'UPLOADED')
        reserveFileOperations(sql, budget, operation);
      return file;
    }
    case 'finishUpload':
      return store.finish(
        id,
        String(input.leaseId),
        'upload',
        input,
        input.failed === true,
      );
    case 'finishCompletion':
      return store.finish(
        id,
        String(input.leaseId),
        'complete',
        input,
        input.failed === true,
      );
    default:
      throw apiError('Unknown file operation');
  }
};
