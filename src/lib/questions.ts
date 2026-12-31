// Questions that more than one place asks (ADR-0047).
import type { Question } from './confirm';

export const retireQuestion = (board: string, run: Question['run']): Question => ({
  title: `Retire “${board}”?`,
  body: 'It leaves the dashboard, the pickers and search, and nobody can change it any more.',
  note: 'Nothing is deleted. You can bring it back in the workspace settings.',
  action: 'Retire board',
  run,
});

export const deactivateQuestion = (
  team: string,
  boards: string[],
  run: Question['run'],
): Question => ({
  title: `Deactivate @${team}?`,
  body:
    boards.length === 0
      ? 'It gives access to no boards. Its members leave the team.'
      : `Its members lose the access it gives to: ${boards.join(', ')}.`,
  note: 'You can reinstate it later.',
  action: 'Deactivate team',
  run,
});

export const signOutQuestion = (run: Question['run'], unsent = 0): Question => ({
  title: 'Sign out?',
  body: 'This signs you out on this device only.',
  note:
    unsent > 0
      ? `${unsent} change${unsent === 1 ? '' : 's'} not sent yet will be lost.`
      : undefined,
  action: 'Sign out',
  offline: true,
  run,
});
