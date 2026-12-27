import { expect, it, vi } from 'vitest';

import { enqueueOutbox } from '@/workspace/events/enqueue-outbox.util';
import { processOutbox } from '@/workspace/events/process-outbox.util';
import { runInNewWorkspace } from '../utils/run-in-new-workspace.util';

it('stops retrying a failed file cleanup job after five attempts', () =>
  runInNewWorkspace(async ({ storage }) => {
    const cleanup = vi.fn(async () => {
      throw new Error('Unavailable');
    });
    enqueueOutbox(storage.sql, 'file-cleanup', {});
    for (let index = 1; index <= 8; index++)
      await processOutbox(
        storage,
        { 'file-cleanup': cleanup },
        Date.now() + index * 3_600_000,
      );
    expect(cleanup).toHaveBeenCalledTimes(5);
  }));
