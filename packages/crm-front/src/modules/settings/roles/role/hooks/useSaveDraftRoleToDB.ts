import { GET_ROLES } from '@/settings/roles/graphql/queries/getRolesQuery';
import { useRemoveFieldPermissionInDraftRole } from '@/settings/roles/role-permissions/object-level-permissions/field-permissions/hooks/useRemoveFieldPermissionInDraftRole';
import { newFieldPermissionsFilter } from '@/settings/roles/role/utils/newFieldPermissionsFilter';
import { settingsDraftRoleFamilyState } from '@/settings/roles/states/settingsDraftRoleFamilyState';
import { settingsPersistedRoleFamilyState } from '@/settings/roles/states/settingsPersistedRoleFamilyState';
import { useAtomFamilyStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomFamilyStateValue';
import { getOperationName } from '~/utils/getOperationName';
import { isDefined, isNonEmptyArray } from 'crm-shared/utils';
import { useMutation } from '@apollo/client/react';
import { type Role, SaveRoleDocument } from '~/generated-metadata/graphql';
import { getRoleDirtyFields } from '@/settings/roles/role/utils/getRoleDirtyFields';

const ROLE_BASIC_KEYS: Array<keyof Role> = [
  'label',
  'description',
  'icon',
  'canUpdateAllSettings',
  'canAccessAllTools',
  'canAccessAllAgentChatChannels',
  'canReadAllObjectRecords',
  'canUpdateAllObjectRecords',
  'canSoftDeleteAllObjectRecords',
  'canDestroyAllObjectRecords',
  'canBeAssignedToUsers',
  'canBeAssignedToAgents',
  'canBeAssignedToApiKeys',
];

export const useSaveDraftRoleToDB = ({
  roleId,
  isCreateMode,
  onSuccess,
}: {
  roleId: string;
  isCreateMode: boolean;
  onSuccess?: (savedRoleId: string) => void | Promise<void>;
}) => {
  const [saveRole] = useMutation(SaveRoleDocument);
  const settingsPersistedRole = useAtomFamilyStateValue(
    settingsPersistedRoleFamilyState,
    roleId,
  );

  const settingsDraftRole = useAtomFamilyStateValue(
    settingsDraftRoleFamilyState,
    roleId,
  );

  const dirtyFields = getRoleDirtyFields(
    settingsDraftRole,
    settingsPersistedRole,
  );

  const fieldPermissionsThatShouldntBeCreatedBecauseTheyAreUseless =
    settingsDraftRole.fieldPermissions?.filter((fieldPermissionToFilter) => {
      const fieldPermissionDoesntExistYetInPersistedFieldPermissions =
        !settingsPersistedRole?.fieldPermissions?.some(
          (persistedFieldPermissionToFilter) =>
            persistedFieldPermissionToFilter.fieldMetadataId ===
            fieldPermissionToFilter.fieldMetadataId,
        );

      return (
        fieldPermissionToFilter.canReadFieldValue !== false &&
        fieldPermissionToFilter.canUpdateFieldValue !== false &&
        fieldPermissionDoesntExistYetInPersistedFieldPermissions
      );
    });

  const onlyMeaningfulFieldPermissions =
    dirtyFields.fieldPermissions?.filter(
      (dirtyFieldPermissionToFilter) =>
        !fieldPermissionsThatShouldntBeCreatedBecauseTheyAreUseless?.some(
          (fieldPermissionThatShouldntBeCreatedToFilter) =>
            dirtyFieldPermissionToFilter.fieldMetadataId ===
            fieldPermissionThatShouldntBeCreatedToFilter.fieldMetadataId,
        ),
    ) ?? [];

  const fieldPermissionsToUpsert = onlyMeaningfulFieldPermissions.filter(
    (dirtyFieldPermission) =>
      newFieldPermissionsFilter(
        dirtyFieldPermission,
        settingsPersistedRole?.fieldPermissions,
      ),
  );

  const { removeFieldPermissionInDraftRole } =
    useRemoveFieldPermissionInDraftRole();

  const removeUselessFieldPermissions = () => {
    if (
      isNonEmptyArray(
        fieldPermissionsThatShouldntBeCreatedBecauseTheyAreUseless,
      ) === true
    ) {
      for (const fieldPermissionToRemoveInDraftRole of fieldPermissionsThatShouldntBeCreatedBecauseTheyAreUseless) {
        removeFieldPermissionInDraftRole(
          roleId,
          fieldPermissionToRemoveInDraftRole.fieldMetadataId,
        );
      }
    }
  };

  const saveDraftRoleToDB = async () => {
    removeUselessFieldPermissions();
    const properties =
      isCreateMode || ROLE_BASIC_KEYS.some((key) => key in dirtyFields)
        ? {
            label: settingsDraftRole.label,
            description: settingsDraftRole.description,
            icon: settingsDraftRole.icon,
            canUpdateAllSettings: settingsDraftRole.canUpdateAllSettings,
            canAccessAllTools: settingsDraftRole.canAccessAllTools,
            canAccessAllAgentChatChannels:
              settingsDraftRole.canAccessAllAgentChatChannels,
            canReadAllObjectRecords: settingsDraftRole.canReadAllObjectRecords,
            canUpdateAllObjectRecords:
              settingsDraftRole.canUpdateAllObjectRecords,
            canSoftDeleteAllObjectRecords:
              settingsDraftRole.canSoftDeleteAllObjectRecords,
            canDestroyAllObjectRecords:
              settingsDraftRole.canDestroyAllObjectRecords,
            canBeAssignedToUsers: settingsDraftRole.canBeAssignedToUsers,
            canBeAssignedToAgents: settingsDraftRole.canBeAssignedToAgents,
            canBeAssignedToApiKeys: settingsDraftRole.canBeAssignedToApiKeys,
          }
        : undefined;
    const { data } = await saveRole({
      variables: {
        input: {
          id: roleId,
          create: isCreateMode,
          properties,
          permissionFlagKeys: isDefined(dirtyFields.permissionFlags)
            ? (settingsDraftRole.permissionFlags?.map(({ flag }) => flag) ?? [])
            : undefined,
          objectPermissions: isDefined(dirtyFields.objectPermissions)
            ? (settingsDraftRole.objectPermissions?.map(
                ({
                  objectMetadataId,
                  canReadObjectRecords,
                  canUpdateObjectRecords,
                  canSoftDeleteObjectRecords,
                  canDestroyObjectRecords,
                }) => ({
                  objectMetadataId,
                  canReadObjectRecords,
                  canUpdateObjectRecords,
                  canSoftDeleteObjectRecords,
                  canDestroyObjectRecords,
                }),
              ) ?? [])
            : undefined,
          fieldPermissions: fieldPermissionsToUpsert.length
            ? fieldPermissionsToUpsert.map(
                ({
                  objectMetadataId,
                  fieldMetadataId,
                  canReadFieldValue,
                  canUpdateFieldValue,
                }) => ({
                  objectMetadataId,
                  fieldMetadataId,
                  canReadFieldValue,
                  canUpdateFieldValue,
                }),
              )
            : undefined,
          workspaceMemberIds:
            isCreateMode && settingsDraftRole.canBeAssignedToUsers
              ? settingsDraftRole.workspaceMembers.map((member) => member.id)
              : undefined,
          apiKeyIds:
            isCreateMode && settingsDraftRole.canBeAssignedToApiKeys
              ? settingsDraftRole.apiKeys.map((key) => key.id)
              : undefined,
        },
      },
      refetchQueries: [getOperationName(GET_ROLES) ?? ''],
      awaitRefetchQueries: true,
    });
    if (data?.saveRole) {
      await onSuccess?.(data.saveRole.id);
    }
  };
  return { saveDraftRoleToDB };
};
