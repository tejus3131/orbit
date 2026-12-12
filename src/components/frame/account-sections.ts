import type { IconName } from '../ui/icon-paths';
import type { AccountSection } from '../../lib/nav/addresses';

export const ACCOUNT_SECTION_LABELS: Record<AccountSection, { label: string; icon: IconName }> = {
  profile: { label: 'Profile', icon: 'user' },
  notifications: { label: 'Notifications', icon: 'bell' },
  appearance: { label: 'Appearance', icon: 'sun' },
  security: { label: 'Security', icon: 'lock' },
  agents: { label: 'Agents', icon: 'robot' },
  data: { label: 'Your data', icon: 'tray' },
};
