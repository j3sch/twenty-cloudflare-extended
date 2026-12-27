import { gql } from '@apollo/client';

export const SAVE_ROLE = gql`
  mutation SaveRole($input: SaveRoleInput!) {
    saveRole(input: $input) {
      id
    }
  }
`;
