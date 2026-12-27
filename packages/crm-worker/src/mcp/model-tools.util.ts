import { computeRecordTableName } from '@/workspace/metadata/utils/compute-record-table-name.util';
import { GraphQLBoolean } from 'graphql';
import { TAG_COLORS } from 'crm-shared/constants';
import { FieldMetadataType } from 'crm-shared/types';
import { isDefined } from 'crm-shared/utils';
import { apiError } from '@/shared/errors/api-error.util';
import { type RecordQueryContext } from '@/workspace/record-api/types/record-query.type';
import { type MetadataOperationContext } from '@/workspace/metadata/types/metadata-operation-context.type';
import {
  type FieldMetadataOption,
  type FieldMetadataRow,
} from '@/workspace/metadata/types/field-metadata-row.type';
import { type CreateFieldInput } from '@/workspace/metadata/types/field-metadata-inputs.type';
import { CUSTOM_APPLICATION_ID } from '@/workspace/metadata/constants/metadata-application-ids.constant';
import { computeFieldColumn } from '@/workspace/metadata/ddl/compute-field-column.util';
import { quoteIdentifier } from '@/workspace/record-api/sql/record-sql.util';
import { createObject } from '@/workspace/metadata/operations/create-object.operation';
import { updateObject } from '@/workspace/metadata/operations/update-object.operation';
import { createField } from '@/workspace/metadata/operations/create-field.operation';
import { updateField } from '@/workspace/metadata/operations/update-field.operation';
import {
  createObjectUi,
  synchronizeObjectUi,
} from '@/workspace/metadata/operations/utils/synchronize-object-ui.util';
import { type RegisterChange } from '@/mcp/configuration-tools.util';
import {
  requiredString,
  optionalString,
  inputList,
  configurationObject,
} from '@/mcp/configuration-input.util';

const TYPES = [
  FieldMetadataType.TEXT,
  FieldMetadataType.NUMBER,
  FieldMetadataType.BOOLEAN,
  FieldMetadataType.DATE,
  FieldMetadataType.DATE_TIME,
  FieldMetadataType.SELECT,
  FieldMetadataType.MULTI_SELECT,
  FieldMetadataType.RELATION,
];
const appearance = { description: optionalString, icon: optionalString };
const properties = {
  ...appearance,
  isNullable: {
    type: GraphQLBoolean,
    description:
      'Required fields need a non-null default and no existing nulls.',
  },
  defaultValue: {
    ...optionalString,
    description:
      'Literal value as text. Use a JSON string array for MULTI_SELECT, null to clear.',
  },
  options: inputList('McpFieldOption', {
    label: requiredString,
    value: requiredString,
    color: optionalString,
  }),
};
type Properties = Pick<
  CreateFieldInput,
  'description' | 'icon' | 'isNullable'
> & {
  defaultValue?: string | null;
  options?: Pick<FieldMetadataOption, 'label' | 'value' | 'color'>[];
};
const quote = (value: string) => "'" + value.replaceAll("'", "''") + "'";
const parseDefault = (
  type: string,
  value: string | null,
  options?: Properties['options'] | null,
) => {
  if (value === null) return null;
  if (type === 'TEXT') return quote(value);
  if (type === 'NUMBER' && value.trim() && Number.isFinite(Number(value)))
    return Number(value);
  if (type === 'BOOLEAN' && ['true', 'false'].includes(value))
    return value === 'true';
  if (type === 'DATE' || type === 'DATE_TIME') {
    const date = new Date(value);
    if (Number.isFinite(date.getTime())) {
      if (type === 'DATE' && date.toISOString().slice(0, 10) === value)
        return quote(value);
      if (type === 'DATE_TIME' && /^\d{4}-\d\d-\d\dT/.test(value))
        return quote(date.toISOString());
    }
  }
  if (type === 'SELECT' && options?.some((item) => item.value === value))
    return quote(value);
  if (type === 'MULTI_SELECT') {
    let values: unknown;
    try {
      values = JSON.parse(value);
    } catch {
      throw apiError('Expected a JSON array of option values');
    }
    if (
      Array.isArray(values) &&
      values.every((entry) => options?.some((item) => item.value === entry))
    )
      return [...new Set<string>(values)].map(quote);
  }
  throw apiError('Default does not match the field type or its options');
};

const fieldProperties = (
  operation: MetadataOperationContext,
  objectName: string,
  type: FieldMetadataType,
  input: Properties,
  field?: FieldMetadataRow,
) => {
  const { options, defaultValue, isNullable, ...rest } = input;
  if (options !== undefined) {
    if (
      !['SELECT', 'MULTI_SELECT'].includes(type) ||
      !options?.length ||
      options.length > 200
    )
      throw apiError('Expected 1 to 200 select options');
    if (
      options.some(
        (option) => !/^([A-Z]|_[A-Z0-9])[A-Z0-9_]*$/.test(option.value),
      )
    )
      throw apiError('Use uppercase GraphQL enum values');
    if (
      field?.options?.some(
        (old) => !options.some((option) => old.value === option.value),
      )
    )
      throw apiError(
        'Removing or changing stored option values is not allowed',
      );
  }
  if (
    type === 'RELATION' &&
    (isNullable !== undefined || defaultValue !== undefined)
  )
    throw apiError('Relations must remain nullable and have no default');
  if (isNullable === null) throw apiError('Invalid nullability');
  const nextDefault =
    defaultValue === undefined
      ? field?.defaultValue
      : parseDefault(type, defaultValue, options ?? field?.options);
  if (!(isNullable ?? field?.isNullable ?? true)) {
    if (!isDefined(nextDefault))
      throw apiError('Required fields need a default');
    if (!field || field.isNullable) {
      const column = field && computeFieldColumn(field);
      const table = quoteIdentifier(computeRecordTableName(objectName));
      const where = column
        ? ' WHERE ' + quoteIdentifier(column.columnName) + ' IS NULL'
        : '';
      if (
        operation.sql
          .exec('SELECT 1 FROM ' + table + where + ' LIMIT 1')
          .toArray().length
      )
        throw apiError(
          'Fill existing missing values before requiring this field',
        );
    }
  }
  return {
    ...rest,
    ...(isDefined(isNullable) ? { isNullable } : {}),
    ...(defaultValue !== undefined ? { defaultValue: nextDefault } : {}),
    ...(options
      ? {
          options: options.map(({ label, value, color }, position) => {
            const previous = field?.options?.find(
              (option) => option.value === value,
            );
            const selected = color ?? previous?.color ?? 'gray';
            if (!TAG_COLORS.some((entry) => entry === selected))
              throw apiError('Invalid option color');
            return {
              id: previous?.id ?? crypto.randomUUID(),
              label,
              value,
              color: selected,
              position,
            };
          }),
        }
      : {}),
  };
};

export const addModelTools = (
  context: RecordQueryContext,
  change: RegisterChange,
) => {
  const objectNames = {
    nameSingular: requiredString,
    namePlural: requiredString,
    labelSingular: requiredString,
    labelPlural: requiredString,
  };
  change(
    'DATA_MODEL',
    'create_custom_object',
    'Create a CRM object with standard fields, record layout and views.',
    { ...objectNames, ...appearance },
    (operation, input) => {
      const object = createObject(operation, {
        ...(input as Parameters<typeof createObject>[1]),
        icon: typeof input.icon === 'string' ? input.icon : 'IconBox',
      });
      createObjectUi(operation, object);
      return {
        targetId: object.id,
        result: { id: object.id, nameSingular: object.nameSingular },
      };
    },
  );
  change(
    'DATA_MODEL',
    'update_custom_object',
    'Edit a custom object’s display labels, icon or description. API names stay stable.',
    {
      objectMetadataId: requiredString,
      labelSingular: optionalString,
      labelPlural: optionalString,
      ...appearance,
    },
    (operation, { objectMetadataId, ...changes }) => {
      const { object } = configurationObject(
        context,
        operation,
        objectMetadataId,
      );
      if (
        object.applicationId !== CUSTOM_APPLICATION_ID ||
        !Object.keys(changes).length
      )
        throw apiError('Expected changes to a custom object');
      const { id, labelSingular, labelPlural, description, icon } = object;
      const updated = updateObject(operation, {
        id,
        update: {
          ...changes,
          ...(changes.labelSingular || changes.labelPlural
            ? { isLabelSyncedWithName: false }
            : {}),
        },
      });
      return {
        targetId: id,
        before: { labelSingular, labelPlural, description, icon },
        result: {
          id,
          labelSingular: updated.labelSingular,
          labelPlural: updated.labelPlural,
        },
      };
    },
  );
  change(
    'DATA_MODEL',
    'create_custom_field',
    'Add TEXT, NUMBER, BOOLEAN, DATE, DATE_TIME, SELECT, MULTI_SELECT or RELATION. Relations create an inverse field and default to MANY_TO_ONE.',
    {
      objectMetadataId: requiredString,
      name: requiredString,
      label: requiredString,
      type: requiredString,
      targetObjectMetadataId: optionalString,
      targetFieldLabel: optionalString,
      relationType: optionalString,
      ...properties,
    },
    (
      operation,
      {
        objectMetadataId,
        name,
        label,
        type: requestedType,
        targetObjectMetadataId,
        targetFieldLabel,
        relationType,
        ...input
      },
    ) => {
      const { object } = configurationObject(
        context,
        operation,
        objectMetadataId,
      );
      const type = TYPES.find((entry) => entry === requestedType);
      if (!type || !String(label).trim())
        throw apiError('Invalid field type or label');
      let relationCreationPayload: CreateFieldInput['relationCreationPayload'];
      if (type === 'RELATION') {
        const target = configurationObject(
          context,
          operation,
          targetObjectMetadataId,
        ).object;
        const direction = relationType ?? 'MANY_TO_ONE';
        if (
          typeof targetFieldLabel !== 'string' ||
          !targetFieldLabel.trim() ||
          (direction !== 'MANY_TO_ONE' && direction !== 'ONE_TO_MANY')
        )
          throw apiError('Invalid relation target or direction');
        relationCreationPayload = {
          type: direction,
          targetObjectMetadataId: target.id,
          targetFieldLabel,
        };
      } else if (
        [targetObjectMetadataId, targetFieldLabel, relationType].some(isDefined)
      )
        throw apiError('Unexpected relation settings');
      const fields = createField(operation, {
        objectMetadataId: object.id,
        name: String(name),
        label: String(label),
        type,
        relationCreationPayload,
        ...fieldProperties(operation, object.nameSingular, type, input),
      });
      for (const id of new Set(fields.map((field) => field.objectMetadataId)))
        synchronizeObjectUi(
          operation,
          operation.store.findById('objectMetadata', id)!,
        );
      return {
        targetId: fields[0].id,
        result: {
          fields: fields.map(({ id, name, objectMetadataId }) => ({
            id,
            name,
            objectMetadataId,
          })),
        },
      };
    },
  );
  change(
    'DATA_MODEL',
    'update_custom_field',
    'Edit a custom field or relation label, name, icon or description. Supply all options to reorder, recolor, relabel or add choices. Values and relation targets cannot be removed or replaced.',
    {
      objectMetadataId: requiredString,
      fieldMetadataId: requiredString,
      label: optionalString,
      name: optionalString,
      ...properties,
    },
    (operation, { objectMetadataId, fieldMetadataId, ...input }) => {
      const { object, fieldFor } = configurationObject(
        context,
        operation,
        objectMetadataId,
      );
      const field = fieldFor(fieldMetadataId, true);
      if (
        field.applicationId !== CUSTOM_APPLICATION_ID ||
        field.isSystem ||
        field.isSystemSideEffect ||
        !TYPES.includes(field.type) ||
        !Object.keys(input).length
      )
        throw apiError('Expected changes to an editable custom field');
      for (const key of ['label', 'name'])
        if (
          key in input &&
          (typeof input[key] !== 'string' || !input[key].trim())
        )
          throw apiError('Invalid field name or label');
      const changes = fieldProperties(
        operation,
        object.nameSingular,
        field.type,
        input,
        field,
      );
      const updated = updateField(operation, {
        id: field.id,
        update: {
          ...changes,
          ...(field.type !== 'RELATION' && (input.name || input.label)
            ? { isLabelSyncedWithName: false }
            : {}),
        },
      });
      const {
        id,
        name,
        label,
        isNullable,
        options,
        defaultValue,
        description,
        icon,
      } = field;
      return {
        targetId: id,
        before: {
          name,
          label,
          isNullable,
          options,
          defaultValue,
          description,
          icon,
        },
        result: {
          id,
          name: updated.name,
          label: updated.label,
          options: updated.options,
          isNullable: updated.isNullable,
          defaultValue: updated.defaultValue,
        },
      };
    },
  );
};
