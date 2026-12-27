import { type FieldMetadataItem } from '@/object-metadata/types/FieldMetadataItem';
import { isConfiguredJunctionRelationField } from '@/object-record/record-field/ui/utils/junction/isConfiguredJunctionRelationField';
import { isFieldMetadataItemEligibleForRecordForm } from '@/object-record/record-form/utils/isFieldMetadataItemEligibleForRecordForm';

export const shouldDisplayFormMultiEditField = (
  fieldMetadataItem: FieldMetadataItem,
) =>
  isFieldMetadataItemEligibleForRecordForm(fieldMetadataItem) &&
  !fieldMetadataItem.isUnique &&
  !isConfiguredJunctionRelationField(fieldMetadataItem);
