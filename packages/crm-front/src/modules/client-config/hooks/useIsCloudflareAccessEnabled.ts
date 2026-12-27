import { clientConfigApiStatusState } from '@/client-config/states/clientConfigApiStatusState';
import { useAtomStateValue } from '@/ui/utilities/state/jotai/hooks/useAtomStateValue';

export const useIsCloudflareAccessEnabled = () =>
  useAtomStateValue(clientConfigApiStatusState).data?.clientConfig
    .isCloudflareAccessEnabled === true;
