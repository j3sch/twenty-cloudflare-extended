import { useObjectMetadataItem } from '@/object-metadata/hooks/useObjectMetadataItem';
import { useObjectPermissions } from '@/object-record/hooks/useObjectPermissions';
import { useNavigateSidePanel } from '@/side-panel/hooks/useNavigateSidePanel';
import { useLingui } from '@lingui/react/macro';
import { SidePanelPages } from 'crm-shared/types';
import { IconPencil } from 'crm-ui/icon';
import { Button } from 'crm-ui/primitives/input';

type EditRecordButtonProps = {
  objectNameSingular: string;
  objectRecordId: string;
};

export const EditRecordButton = ({
  objectNameSingular,
  objectRecordId,
}: EditRecordButtonProps) => {
  const { t } = useLingui();
  const { navigateSidePanel } = useNavigateSidePanel();
  const { objectMetadataItem } = useObjectMetadataItem({ objectNameSingular });
  const { objectPermissionsByObjectMetadataId } = useObjectPermissions();
  if (
    !objectPermissionsByObjectMetadataId[objectMetadataItem.id]
      ?.canUpdateAllRecords ||
    !objectMetadataItem.updatableFields.length
  ) {
    return null;
  }
  return (
    <Button
      variant="outline"
      size="sm"
      startIcon={<IconPencil />}
      onClick={() =>
        navigateSidePanel({
          page: SidePanelPages.RecordUpdateForm,
          pageTitle: t`Edit field values`,
          pageIcon: IconPencil,
          recordToUpdate: { objectNameSingular, objectRecordId },
          resetNavigationStack: true,
        })
      }
    >{t`Edit field values`}</Button>
  );
};
