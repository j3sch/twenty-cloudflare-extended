import { NavigationMenuItemType } from 'crm-shared/types';
import { type NavigationMenuItem } from '~/generated-metadata/graphql';
import { buildUpdateInputsFromDraft } from '@/navigation-menu-item/edit/utils/buildUpdateInputsFromDraft';

describe('buildUpdateInputsFromDraft', () => {
  it.each([
    [null, true],
    [true, false],
    [false, true],
  ] as const)(
    'saves only the visibility change from %s to %s',
    (previous, isHidden) => {
      const original: NavigationMenuItem = {
        id: 'folder',
        name: 'Accounts',
        type: NavigationMenuItemType.FOLDER,
        position: 1,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
        isHidden: previous,
      };
      const updates = buildUpdateInputsFromDraft({
        draft: [{ ...original, isHidden }],
        workspaceItemsById: new Map([[original.id, original]]),
        idsToRecreateSet: new Set(),
        resolveFolderId: (id) => id,
      });
      expect(updates).toEqual([{ id: original.id, update: { isHidden } }]);
    },
  );
});
