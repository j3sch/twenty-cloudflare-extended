import {
  GraphQLInputObjectType,
  GraphQLList,
  GraphQLNonNull,
  GraphQLString,
  type GraphQLInputFieldConfigMap,
} from 'graphql';
import { apiError } from '@/shared/errors/api-error.util';
import { type RecordQueryContext } from '@/workspace/record-api/types/record-query.type';
import { type MetadataOperationContext } from '@/workspace/metadata/types/metadata-operation-context.type';
import { type FieldMetadataRow } from '@/workspace/metadata/types/field-metadata-row.type';

export const requiredString = { type: new GraphQLNonNull(GraphQLString) };
export const optionalString = { type: GraphQLString };
export const inputList = (
  name: string,
  fields: GraphQLInputFieldConfigMap,
) => ({
  type: new GraphQLList(
    new GraphQLNonNull(new GraphQLInputObjectType({ name, fields })),
  ),
});
export const configurationObject = (
  context: RecordQueryContext,
  { store }: MetadataOperationContext,
  id: unknown,
) => {
  const object = store.findById('objectMetadata', String(id));
  const access = context.permissions.objectRecordsPermissions.find(
    (item) => item.objectMetadataId === id,
  );
  if (!object?.isActive || object.isSystem || !access?.canReadAllRecords)
    throw apiError('Object unavailable', 'FORBIDDEN');
  const fieldFor = (fieldId: unknown, edit = false) => {
    const field = store.findById('fieldMetadata', String(fieldId)) as
      | FieldMetadataRow
      | undefined;
    if (
      !field?.isActive ||
      field.objectMetadataId !== id ||
      access.unreadableFields.includes(field.id) ||
      (edit && access.uneditableFields.includes(field.id)) ||
      (field.relationTargetObjectMetadataId &&
        !context.permissions.objectRecordsPermissions.some(
          (item) =>
            item.objectMetadataId === field.relationTargetObjectMetadataId &&
            item.canReadAllRecords,
        ))
    )
      throw apiError('Field unavailable', 'FORBIDDEN');
    return field;
  };
  return { object, fieldFor, access };
};
