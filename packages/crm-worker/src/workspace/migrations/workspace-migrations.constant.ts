import { initializeIntegrations } from '@/workspace/integrations/initialize-integrations.util';
import { initializeEventStreams } from '@/workspace/subscriptions/initialize-event-streams.util';
import { initializeWorkspaceSettings } from '@/workspace/lifecycle/initialize-workspace-settings.util';
import { createMetadataCollectionHashTable } from '@/workspace/metadata/storage/metadata-collection-hashes.util';
import { createMetadataTables } from '@/workspace/metadata/storage/create-metadata-tables.util';
import { loadStandardMetadata } from '@/workspace/metadata/seed/load-standard-metadata.util';
import { type StandardMetadataSeed } from '@/workspace/metadata/types/standard-metadata-seed.type';
import { type WorkspaceMigration } from '@/workspace/migrations/types/workspace-migration.type';
import { createSearchIndexes } from '@/workspace/search/synchronize-search-indexes.util';
import standardMetadataSeed from '@/workspace/seed/standard-metadata.json';
import { createEventTables } from '@/workspace/events/create-event-tables.util';
import { initializeFileStorage } from '@/files/initialize-file-storage.util';

export const WORKSPACE_MIGRATIONS: WorkspaceMigration[] = [
  {
    name: '0001-create-metadata-tables',
    up: (sql) => {
      createMetadataTables(sql);
      createMetadataCollectionHashTable(sql);
    },
  },
  {
    name: '0002-load-standard-metadata',
    up: (sql) =>
      loadStandardMetadata(
        sql,
        standardMetadataSeed as unknown as StandardMetadataSeed,
      ),
  },
  { name: '0003-create-workspace-event-tables', up: createEventTables },
  { name: '0004-create-workspace-search-indexes', up: createSearchIndexes },
  { name: '0005-initialize-file-uploads', up: initializeFileStorage },
  {
    name: '0006-initialize-workspace-settings',
    up: initializeWorkspaceSettings,
  },
  { name: '0007-initialize-event-streams', up: initializeEventStreams },
  { name: '0008-initialize-integrations', up: initializeIntegrations },
  {
    name: '0009-personal-file-budget',
    up: (sql) => {
      sql.exec(
        'CREATE TABLE sys_fileBudget (day INTEGER PRIMARY KEY, uploads INTEGER NOT NULL, transfers INTEGER NOT NULL, operations INTEGER NOT NULL)',
      );
    },
  },
  {
    name: '0010-navigation-visibility',
    up: (sql) => {
      // New workspaces already include this column in the generated metadata tables.
      if (
        !sql
          .exec("PRAGMA table_info('meta_navigationMenuItem')")
          .toArray()
          .some((column) => column.name === 'isHidden')
      )
        sql.exec(
          'ALTER TABLE "meta_navigationMenuItem" ADD COLUMN "isHidden" INTEGER',
        );
    },
  },
  {
    name: '0011-mcp-configuration',
    up: (sql) => {
      sql.exec(`CREATE TABLE sys_mcpPreview (
        token TEXT PRIMARY KEY, digest TEXT NOT NULL, expiresAt INTEGER NOT NULL
      )`);
      sql.exec(`CREATE TABLE sys_mcpChange (
        id INTEGER PRIMARY KEY, actorId TEXT NOT NULL, action TEXT NOT NULL,
        permission TEXT NOT NULL, targetId TEXT NOT NULL, properties TEXT NOT NULL,
        createdAt TEXT NOT NULL
      )`);
    },
  },
];
