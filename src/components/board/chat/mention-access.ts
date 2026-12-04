// Extracted from BoardChat (card #137): blocked mentions — people and
// teams who can't see this board. The hook is called once from the
// panel so the signals' ownership and disposal stay with it (a pure
// move, no behaviour change).
import { createSignal, onCleanup } from 'solid-js';

import { mentionIds, mentionTeamIds } from '../../../lib/notification-text';
import {
  checkMentionAccess,
  grantMentionAccess,
  requestMentionAccess,
  type BlockedMention,
} from '../../../lib/access';
import {
  checkTeamMentionAccess,
  grantTeamMentionAccess,
  requestTeamMentionAccess,
  type BlockedTeam,
} from '../../../lib/access';
import { errorMessage } from '../../../lib/error-message';
import type { BoardChatProps } from './types';

export function createBoardChatMentionAccess(props: BoardChatProps) {
  // ── blocked mentions (people AND teams) — the same panel as the drawer
  const [blocked, setBlocked] = createSignal<BlockedMention[]>([]);
  const [blockedTeams, setBlockedTeams] = createSignal<BlockedTeam[]>([]);
  const [accessNote, setAccessNote] = createSignal<string | null>(null);
  const [accessBusy, setAccessBusy] = createSignal(false);
  const [accessBody, setAccessBody] = createSignal('');

  const checkBlocked = (text: string) => {
    const ids = mentionIds(text);
    const teamIds = mentionTeamIds(text);
    if (ids.length === 0 && teamIds.length === 0) return;
    setAccessBody(text.slice(0, 200));
    if (ids.length > 0) {
      void checkMentionAccess(props.boardId, ids)
        .then((people) => {
          if (people.length > 0) setBlocked(people);
        })
        .catch(() => {});
    }
    if (teamIds.length > 0) {
      void checkTeamMentionAccess(props.boardId, teamIds)
        .then((teams) => {
          if (teams.length > 0) setBlockedTeams(teams);
        })
        .catch(() => {});
    }
  };

  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  const showAccessNote = (text: string) => {
    setAccessNote(text);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setAccessNote(null), 4500);
  };
  onCleanup(() => clearTimeout(noteTimer));

  const grantAccess = async () => {
    if (accessBusy() || (blocked().length === 0 && blockedTeams().length === 0)) return;
    setAccessBusy(true);
    try {
      if (blocked().length > 0) {
        await grantMentionAccess({
          boardId: props.boardId,
          userIds: blocked().map((person) => person.userId),
          cardId: null,
          body: accessBody(),
        });
        props.onAccessGranted(blocked().map((person) => person.userId));
      }
      if (blockedTeams().length > 0) {
        await grantTeamMentionAccess({
          boardId: props.boardId,
          teamIds: blockedTeams().map((team) => team.teamId),
          cardId: null,
          body: accessBody(),
        });
        props.onTeamAccessGranted(blockedTeams().map((team) => team.teamId));
      }
      showAccessNote('Access granted — they can now see this board and just got your mention.');
      setBlocked([]);
      setBlockedTeams([]);
    } catch (error) {
      showAccessNote(errorMessage(error, 'Could not grant access'));
    } finally {
      setAccessBusy(false);
    }
  };

  const askAdmins = async () => {
    if (accessBusy() || (blocked().length === 0 && blockedTeams().length === 0)) return;
    setAccessBusy(true);
    try {
      if (blocked().length > 0) {
        await requestMentionAccess({
          boardId: props.boardId,
          userIds: blocked().map((person) => person.userId),
          cardId: null,
          body: accessBody(),
        });
      }
      if (blockedTeams().length > 0) {
        await requestTeamMentionAccess({
          boardId: props.boardId,
          teamIds: blockedTeams().map((team) => team.teamId),
          cardId: null,
          body: accessBody(),
        });
      }
      showAccessNote("Asked the workspace admins — you'll be notified when they decide.");
      setBlocked([]);
      setBlockedTeams([]);
    } catch (error) {
      showAccessNote(errorMessage(error, 'Could not ask the admins'));
    } finally {
      setAccessBusy(false);
    }
  };

  return {
    blocked,
    setBlocked,
    blockedTeams,
    setBlockedTeams,
    accessNote,
    setAccessNote,
    accessBusy,
    checkBlocked,
    showAccessNote,
    grantAccess,
    askAdmins,
  };
}
