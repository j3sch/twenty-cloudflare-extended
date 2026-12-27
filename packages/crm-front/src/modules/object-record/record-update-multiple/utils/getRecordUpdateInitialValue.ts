import { type FieldMetadataItem } from '@/object-metadata/types/FieldMetadataItem';
import { type ObjectRecord } from '@/object-record/types/ObjectRecord';
import { isNonEmptyString } from '@sniptt/guards';
import { FieldMetadataType } from 'crm-shared/types';
import { computeMorphRelationGqlFieldName, isDefined } from 'crm-shared/utils';
import { type JsonValue } from 'type-fest';

export const getRecordUpdateInitialValue = (
  record: ObjectRecord | undefined,
  field: FieldMetadataItem,
  inputName: string,
): JsonValue | undefined => {
  // The picker distinguishes untouched fields from an explicit unlink.
  if (!isDefined(record)) {
    return undefined;
  }
  if (field.type !== FieldMetadataType.MORPH_RELATION) {
    return record[inputName] ?? record[field.name] ?? null;
  }
  for (const relation of field.morphRelations ?? []) {
    const target = relation.targetObjectMetadata;
    const name = computeMorphRelationGqlFieldName({
      fieldName: field.name,
      relationType: relation.type,
      targetObjectMetadataNameSingular: target.nameSingular,
      targetObjectMetadataNamePlural: target.namePlural,
    });
    const id = record[name + 'Id'] ?? record[name]?.id;
    if (isNonEmptyString(id)) {
      return { id, targetObjectMetadataId: target.id };
    }
  }
  return null;
};
