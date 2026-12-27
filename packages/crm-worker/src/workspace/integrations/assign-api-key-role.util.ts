import { apiError } from '@/shared/errors/api-error.util';
import { type PermissionContext } from '@/workspace/permissions/types/permission-context.type';
import { type MetadataOperationContext } from '@/workspace/metadata/types/metadata-operation-context.type';
import { createUiMetadataRow } from '@/workspace/metadata/operations/utils/create-ui-metadata-row.util';

export const assignApiKeyRole = (
  { store, sql }: MetadataOperationContext,
  permissions: PermissionContext,
  id: string,
  roleId: string,
) => {
  if (!permissions.permissionFlags.includes('API_KEYS_AND_WEBHOOKS'))
    throw apiError('Permission denied', 'FORBIDDEN');
  const role = store.findById('role', roleId);
  if (!role?.canBeAssignedToApiKeys)
    throw apiError('Role cannot be assigned to integrations');
  if (
    !sql
      .exec(
        'UPDATE "sys_apiKey" SET "roleId" = ?, "updatedAt" = ? WHERE "id" = ? RETURNING "id"',
        roleId,
        new Date().toISOString(),
        id,
      )
      .toArray().length
  )
    throw apiError('API key not found', 'NOT_FOUND');
  store.delete(
    'roleTarget',
    store.findMany('roleTarget', { apiKeyId: id }).map((target) => target.id),
  );
  store.insert(
    'roleTarget',
    createUiMetadataRow('roleTarget', { roleId, apiKeyId: id }),
  );
  return true;
};
