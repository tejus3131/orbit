// What the palette does to your account: the same calls the screens make.
import { markInboxSeen } from '../notifications';

export function markAllRead(): void {
  void markInboxSeen().catch(() => {});
}
