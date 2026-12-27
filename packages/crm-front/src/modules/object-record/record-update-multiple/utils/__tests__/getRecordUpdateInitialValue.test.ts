import { getRecordUpdateInitialValue } from '@/object-record/record-update-multiple/utils/getRecordUpdateInitialValue';
import { getMockObjectMetadataItemOrThrow } from '~/testing/utils/getMockObjectMetadataItemOrThrow';

describe('getRecordUpdateInitialValue', () => {
  const pet = getMockObjectMetadataItemOrThrow('pet');
  const field = pet.fields.find((item) => item.name === 'polymorphicOwner')!;
  it('distinguishes no edit from an empty link', () => {
    expect(
      getRecordUpdateInitialValue(undefined, field, field.name),
    ).toBeUndefined();
    expect(
      getRecordUpdateInitialValue(
        { id: 'pet', __typename: 'Pet' },
        field,
        field.name,
      ),
    ).toBeNull();
  });
  it('preselects the current target of a polymorphic relation', () => {
    expect(
      getRecordUpdateInitialValue(
        { id: 'pet', __typename: 'Pet', polymorphicOwnerRocketId: 'rocket' },
        field,
        field.name,
      ),
    ).toEqual({
      id: 'rocket',
      targetObjectMetadataId: getMockObjectMetadataItemOrThrow('rocket').id,
    });
  });
});
