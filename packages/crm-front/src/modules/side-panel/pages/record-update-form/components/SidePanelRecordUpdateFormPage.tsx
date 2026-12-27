import { useId, useState } from 'react';
import { useStore } from 'jotai';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { useObjectMetadataItem } from '@/object-metadata/hooks/useObjectMetadataItem';
import { useObjectMetadataItems } from '@/object-metadata/hooks/useObjectMetadataItems';
import { useFindOneRecord } from '@/object-record/hooks/useFindOneRecord';
import { useUpdateOneRecord } from '@/object-record/hooks/useUpdateOneRecord';
import { recordFieldInputIsFieldInErrorComponentState } from '@/object-record/record-field/ui/states/recordFieldInputIsFieldInErrorComponentState';
import { getRecordFormFieldInputInstanceId } from '@/object-record/record-form/utils/getRecordFormFieldInputInstanceId';
import { UpdateMultipleRecordsForm } from '@/object-record/record-update-multiple/components/UpdateMultipleRecordsForm';
import { type UpdateMultipleRecordsState } from '@/object-record/record-update-multiple/components/UpdateMultipleRecordsContainer';
import { computeUpdateMultipleRecordsInput } from '@/object-record/record-update-multiple/utils/computeUpdateMultipleRecordsInput';
import { useSidePanelMenu } from '@/side-panel/hooks/useSidePanelMenu';
import { sidePanelNavigationStackState } from '@/side-panel/states/sidePanelNavigationStackState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { SidePanelFooter } from '@/ui/layout/side-panel/components/SidePanelFooter';
import { Button } from 'crm-ui/primitives/input';
import { useToast } from 'crm-ui/components/feedback';

const StyledContainer = styled.div`
  display: flex;
  flex-direction: column;
  height: 100%;
`;

const StyledFields = styled.div`
  flex: 1;
  overflow-y: auto;
`;

type RecordUpdateFormProps = {
  objectNameSingular: string;
  objectRecordId: string;
};

const RecordUpdateForm = ({
  objectNameSingular,
  objectRecordId,
}: RecordUpdateFormProps) => {
  const { t } = useLingui();
  const { record, loading } = useFindOneRecord({
    objectNameSingular,
    objectRecordId,
  });
  const { objectMetadataItem } = useObjectMetadataItem({ objectNameSingular });
  const { objectMetadataItems } = useObjectMetadataItems();
  const { updateOneRecord } = useUpdateOneRecord();
  const { closeSidePanelMenu } = useSidePanelMenu();
  const { enqueueToast } = useToast();
  const store = useStore();
  const formInstanceId = useId();
  const [values, setValues] = useState<UpdateMultipleRecordsState>({});
  const [saving, setSaving] = useState(false);
  const hasChanges = Object.values(values).some((value) => value !== undefined);
  const save = async () => {
    if (saving || !hasChanges || !record) {
      return;
    }
    if (
      objectMetadataItem.fields.some((field) =>
        store.get(
          recordFieldInputIsFieldInErrorComponentState.atomFamily({
            instanceId: getRecordFormFieldInputInstanceId({
              formInstanceId,
              fieldMetadataId: field.id,
            }),
          }),
        ),
      )
    ) {
      document
        .getElementById(formInstanceId)
        ?.querySelector('[role="alert"]')
        ?.scrollIntoView({ block: 'center' });
      return;
    }
    setSaving(true);
    try {
      await updateOneRecord({
        objectNameSingular,
        idToUpdate: objectRecordId,
        updateOneRecordInput: computeUpdateMultipleRecordsInput({
          fieldUpdates: values,
          fieldMetadataItems: objectMetadataItem.fields,
          objectMetadataItems,
        }),
      });
      closeSidePanelMenu();
    } catch (error) {
      enqueueToast({
        status: 'error',
        children:
          error instanceof Error ? error.message : t`An error occurred.`,
      });
    } finally {
      setSaving(false);
    }
  };
  if (!record) {
    return (
      <StyledFields>
        {loading
          ? t`Loading...`
          : t`Something went wrong while loading this page.`}
      </StyledFields>
    );
  }
  return (
    <StyledContainer>
      <StyledFields id={formInstanceId}>
        <UpdateMultipleRecordsForm
          initialRecord={record}
          objectNameSingular={objectNameSingular}
          formInstanceId={formInstanceId}
          disabled={saving}
          values={values}
          onChange={(name, value) =>
            setValues((previous) => ({ ...previous, [name]: value }))
          }
        />
      </StyledFields>
      <SidePanelFooter
        actions={[
          <Button
            key="cancel"
            variant="outline"
            size="sm"
            disabled={saving}
            onClick={() => closeSidePanelMenu()}
          >{t`Cancel`}</Button>,
          <Button
            key="save"
            color="accent"
            variant="solid"
            size="sm"
            disabled={saving || !hasChanges}
            loading={saving}
            onClick={save}
          >{t`Save`}</Button>,
        ]}
      />
    </StyledContainer>
  );
};

export const SidePanelRecordUpdateFormPage = () => {
  const target = useAtomStateValue(sidePanelNavigationStackState).at(
    -1,
  )?.recordToUpdate;
  return target ? (
    <RecordUpdateForm
      key={target.objectRecordId}
      objectRecordId={target.objectRecordId}
      objectNameSingular={target.objectNameSingular}
    />
  ) : null;
};
