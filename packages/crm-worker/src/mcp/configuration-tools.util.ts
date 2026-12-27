import { buildMetadataSnapshot } from '@/workspace/metadata/snapshot/build-metadata-snapshot.util';
import { createRecordCatalog } from '@/workspace/record-api/record-catalog.util';
import { buildRecordSchema } from '@/workspace/record-api/schema/build-record-schema.util';
import { createHash } from 'node:crypto';
import {
  assertValidSchema,
  GraphQLInt,
  GraphQLString,
  type GraphQLInputFieldConfigMap,
} from 'graphql';
import { isDefined } from 'crm-shared/utils';
import { apiError } from '@/shared/errors/api-error.util';
import { getMetadataCollectionHashes } from '@/workspace/metadata/storage/metadata-collection-hashes.util';
import { type MetadataOperationContext } from '@/workspace/metadata/types/metadata-operation-context.type';
import { type RecordQueryContext } from '@/workspace/record-api/types/record-query.type';
import {
  type MetadataWriter,
  type RegisterTool,
} from '@/mcp/layout-tools.util';

type Input = Record<string, unknown>;
type Change = { targetId: string; before?: Input; result: Input };
export type RegisterChange = (
  permission: 'VIEWS' | 'DATA_MODEL',
  name: string,
  description: string,
  fields: GraphQLInputFieldConfigMap,
  apply: (operation: MetadataOperationContext, input: Input) => Change,
) => void;

const PREVIEW_TTL = 5 * 60 * 1000;

export const configurationTools = (
  { sql, permissions }: RecordQueryContext,
  add: RegisterTool,
  write: MetadataWriter,
): RegisterChange => {
  const actorId = permissions.userWorkspaceId;
  const grants = permissions.permissionFlags;
  if (grants.includes('VIEWS') || grants.includes('DATA_MODEL')) {
    add(
      'list_configuration_changes',
      'List recent MCP view and model changes made by this principal under current grants. Values are omitted.',
      { limit: { type: GraphQLInt } },
      ({ limit }) => {
        const size = limit ?? 25;
        if (typeof size !== 'number' || size < 1 || size > 100)
          throw apiError('Expected a limit between 1 and 100');
        return {
          changes: sql
            .exec(
              `SELECT action, targetId, properties, createdAt, actorId FROM sys_mcpChange
        WHERE actorId=? AND permission IN (?,?) ORDER BY id DESC LIMIT ?`,
              actorId,
              grants.includes('VIEWS') ? 'VIEWS' : '',
              grants.includes('DATA_MODEL') ? 'DATA_MODEL' : '',
              size,
            )
            .toArray(),
        };
      },
      true,
      'METADATA',
    );
  }
  return (permission, name, description, fields, apply) => {
    if (!grants.includes(permission)) return;
    add(
      name,
      description +
        ' Omit confirmationToken to preview. After approval, repeat the same arguments with the returned single-use token within five minutes.',
      {
        ...fields,
        confirmationToken: { type: GraphQLString },
      },
      ({ confirmationToken, ...input }) => {
        const run = (operation: MetadataOperationContext) => {
          const change = apply(operation, input);
          if (permission === 'DATA_MODEL') {
            // A schema that cannot load would also prevent further MCP requests.
            const snapshot = buildMetadataSnapshot(
              operation.store,
              'validation',
            );
            try {
              assertValidSchema(
                buildRecordSchema(createRecordCatalog(snapshot)),
              );
            } catch {
              throw apiError(
                'This change would make the record schema invalid',
              );
            }
          }
          return change;
        };
        const digest = createHash('sha256')
          .update(
            JSON.stringify([
              actorId,
              name,
              input,
              getMetadataCollectionHashes(sql),
            ]),
          )
          .digest('hex');
        if (isDefined(confirmationToken)) {
          return write((operation) => {
            if (
              !sql
                .exec(
                  'DELETE FROM sys_mcpPreview WHERE token=? AND digest=? AND expiresAt>? RETURNING token',
                  String(confirmationToken),
                  digest,
                  Date.now(),
                )
                .toArray().length
            )
              throw apiError(
                'Invalid, expired or stale confirmation. Preview again.',
              );
            const { targetId, result } = run(operation);
            sql.exec(
              'INSERT INTO sys_mcpChange (actorId,action,permission,targetId,properties,createdAt) VALUES (?,?,?,?,?,?)',
              actorId,
              name,
              permission,
              targetId,
              JSON.stringify(Object.keys(input)),
              new Date().toISOString(),
            );
            sql.exec(
              'DELETE FROM sys_mcpChange WHERE id <= (SELECT MAX(id)-500 FROM sys_mcpChange)',
            );
            return { ...result, applied: true };
          });
        }
        // Throw inside the metadata transaction so schema changes and generated UI rows roll back together.
        const rollback = new Error('Preview complete');
        let before: Input | undefined;
        try {
          write((operation) => {
            before = run(operation).before;
            throw rollback;
          });
        } catch (error) {
          if (error !== rollback) throw error;
        }
        const token = crypto.randomUUID();
        const expiresAt = Date.now() + PREVIEW_TTL;
        sql.exec(
          'DELETE FROM sys_mcpPreview WHERE expiresAt<=? OR rowid IN (SELECT rowid FROM sys_mcpPreview ORDER BY rowid DESC LIMIT -1 OFFSET 99)',
          Date.now(),
        );
        sql.exec(
          'INSERT INTO sys_mcpPreview VALUES (?,?,?)',
          token,
          digest,
          expiresAt,
        );
        return {
          applied: false,
          action: name,
          scope: 'WORKSPACE',
          before: before ?? null,
          proposed: input,
          confirmationToken: token,
          expiresAt: new Date(expiresAt).toISOString(),
        };
      },
      false,
      'METADATA',
    );
  };
};
