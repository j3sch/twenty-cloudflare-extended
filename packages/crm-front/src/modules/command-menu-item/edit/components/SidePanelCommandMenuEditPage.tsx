import { useContext } from 'react';
import { styled } from '@linaria/react';
import { useLingui } from '@lingui/react/macro';
import { CommandMenuContext } from '@/command-menu-item/contexts/CommandMenuContext';
import { CommandMenuContextProvider } from '@/command-menu-item/contexts/CommandMenuContextProvider';
import { CommandMenuItemContainerType } from '@/command-menu-item/types/CommandMenuItemContainerType';
import { commandMenuItemsDraftState } from '@/command-menu-item/edit/states/commandMenuItemsDraftState';
import { commandMenuItemsSelector } from '@/command-menu-item/states/commandMenuItemsSelector';
import { useAtomState } from '@/ui/utilities/state/jotai/hooks/useAtomState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';
import { themeCssVariables } from 'crm-ui/theme';

const StyledActions = styled.div`
  color: ${themeCssVariables.font.color.primary};
  display: flex;
  flex-direction: column;
  font-size: ${themeCssVariables.font.size.sm};
  gap: ${themeCssVariables.spacing[3]};
  padding: ${themeCssVariables.spacing[4]};
`;

const StyledAction = styled.label`
  align-items: center;
  cursor: pointer;
  display: flex;
  gap: ${themeCssVariables.spacing[2]};
`;

const CommandMenuEditList = () => {
  const { t } = useLingui();
  const { commandMenuItems: availableCommands } =
    useContext(CommandMenuContext);
  const [commandMenuItemsDraft, setCommandMenuItemsDraft] = useAtomState(
    commandMenuItemsDraftState,
  );
  const commandMenuItems = useAtomStateValue(commandMenuItemsSelector);
  const items = commandMenuItemsDraft ?? commandMenuItems;
  return (
    <StyledActions>
      <strong>{t`Edit actions`}</strong>
      {availableCommands
        .filter((item) => items.some((entry) => entry.id === item.id))
        .map((item) => (
          <StyledAction key={item.id}>
            <input
              type="checkbox"
              checked={Boolean(item.isPinned)}
              onChange={() =>
                setCommandMenuItemsDraft(
                  items.map((entry) =>
                    entry.id === item.id
                      ? { ...entry, isPinned: !item.isPinned }
                      : entry,
                  ),
                )
              }
            />
            {item.shortLabel || item.label}
          </StyledAction>
        ))}
    </StyledActions>
  );
};

export const SidePanelCommandMenuEditPage = () => (
  <CommandMenuContextProvider
    displayType="button"
    containerType={CommandMenuItemContainerType.ShowPageHeader}
    isInPreviewMode={true}
  >
    <CommandMenuEditList />
  </CommandMenuContextProvider>
);
