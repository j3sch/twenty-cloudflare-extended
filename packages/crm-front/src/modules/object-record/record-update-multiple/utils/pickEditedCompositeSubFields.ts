import { isUpdateRecordValueEmpty } from '@/object-record/record-update-multiple/utils/isUpdateRecordValueEmpty';
import { FieldMetadataType } from 'crm-shared/types';
import { isPlainObject } from 'crm-shared/utils';
import { type JsonObject } from 'type-fest';

export const pickEditedCompositeSubFields = ({
  fieldType,
  previousValue,
  value,
}: {
  fieldType: FieldMetadataType;
  previousValue: unknown;
  value: JsonObject;
}): JsonObject | undefined => {
  const previouslyEditedSubFieldNames = isPlainObject(previousValue)
    ? Object.keys(previousValue)
    : [];

  const editedSubFields = Object.fromEntries(
    Object.entries(value).filter(
      ([subFieldName, subFieldValue]) =>
        previouslyEditedSubFieldNames.includes(subFieldName) ||
        !isUpdateRecordValueEmpty(subFieldValue),
    ),
  );

  if (Object.keys(editedSubFields).length === 0) {
    return undefined;
  }

  if (fieldType === FieldMetadataType.ADDRESS) {
    return {
      ...editedSubFields,
      addressLat: value.addressLat ?? null,
      addressLng: value.addressLng ?? null,
    };
  }

  return editedSubFields;
};
