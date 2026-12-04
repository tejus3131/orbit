// Extracted from CardDrawer (card #137): blocked mentions — people who
// can't see this board. The hook is called once from the drawer so the
// signals' ownership and disposal stay with the drawer (a pure move, no
// behaviour change).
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
import type { CardView } from '../../../lib/boards';
import type { CardDrawerProps } from './types';

// The server never notifies someone who can't see the board; the moment
// a comment/description mentions such a person, this panel offers the
// author the board's configured path: grant directly (delegation ON or
// an owner/admin author) or ask the workspace admins (delegation OFF).
export function createMentionAccess(
  props: CardDrawerProps,
  { card, cardIdNow }: { card: () => CardView | undefined; cardIdNow: () => string },
) {
  const [blocked, setBlocked] = createSignal<BlockedMention[]>([]);
  const [blockedTeams, setBlockedTeams] = createSignal<BlockedTeam[]>([]);
  const [accessNote, setAccessNote] = createSignal<string | null>(null);
  const [accessBusy, setAccessBusy] = createSignal(false);
  const [accessBody, setAccessBody] = createSignal('');

  /** Confirmations fade themselves out — no lingering strip. */
  let noteTimer: ReturnType<typeof setTimeout> | undefined;
  const showAccessNote = (text: string) => {
    setAccessNote(text);
    clearTimeout(noteTimer);
    noteTimer = setTimeout(() => setAccessNote(null), 4500);
  };
  onCleanup(() => clearTimeout(noteTimer));

  /** Did the text we just sent mention someone (or a team) without
   *  board access? Either lands in the access panel. */
  const checkBlocked = (text: string) => {
    const ids = mentionIds(text);
    const teamIds = mentionTeamIds(text);
    const boardId = card()?.board_id;
    if ((ids.length === 0 && teamIds.length === 0) || !boardId) return;
    setAccessBody(text.slice(0, 200));
    if (ids.length > 0) {
      void checkMentionAccess(boardId, ids)
        .then((people) => {
          if (people.length > 0) setBlocked(people);
        })
        .catch(() => {});
    }
    if (teamIds.length > 0) {
      void checkTeamMentionAccess(boardId, teamIds)
        .then((teams) => {
          if (teams.length > 0) setBlockedTeams(teams);
        })
        .catch(() => {});
    }
  };
  const blockedNames = () =>
    blocked()
      .map((person) => person.name)
      .join(', ');
  const grantAccess = async () => {
    if (accessBusy() || (blocked().length === 0 && blockedTeams().length === 0)) return;
    setAccessBusy(true);
    try {
      if (blocked().length === 0) {
        // Only teams are blocked — the team grant is the whole flow.
        await grantTeamMentionAccess({
          boardId: card()?.board_id ?? '',
          teamIds: blockedTeams().map((team) => team.teamId),
          cardId: cardIdNow(),
          body: accessBody(),
        });
        props.onTeamAccessGranted(blockedTeams().map((team) => team.teamId));
        showAccessNote(
          `Access granted — ${blockedTeams()
            .map((team) => `@${team.name}`)
            .join(', ')} can now see this board and just got your mention.`,
        );
        setBlockedTeams([]);
        return;
      }
      await grantMentionAccess({
        boardId: card()?.board_id ?? '',
        userIds: blocked().map((person) => person.userId),
        cardId: cardIdNow(),
        body: accessBody(),
      });
      props.onAccessGranted(blocked().map((person) => person.userId));
      showAccessNote(
        `Access granted — ${blockedNames()} can now see this board and just got your mention.`,
      );
      setBlocked([]);
    } catch (error) {
      setAccessNote(errorMessage(error, 'Could not grant access'));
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
          boardId: card()?.board_id ?? '',
          userIds: blocked().map((person) => person.userId),
          cardId: cardIdNow(),
          body: accessBody(),
        });
      }
      if (blockedTeams().length > 0) {
        await requestTeamMentionAccess({
          boardId: card()?.board_id ?? '',
          teamIds: blockedTeams().map((team) => team.teamId),
          cardId: cardIdNow(),
          body: accessBody(),
        });
      }
      const names = [
        ...blocked().map((person) => person.name),
        ...blockedTeams().map((team) => `@${team.name}`),
      ].join(', ');
      showAccessNote(
        `Asked the workspace admins to give ${names} access — you'll be notified when they decide.`,
      );
      setBlocked([]);
      setBlockedTeams([]);
    } catch (error) {
      showAccessNote(errorMessage(error, 'Could not ask the admins'));
    } finally {
      setAccessBusy(false);
    }
  };
  /** Grant blocked TEAMS access (the same flow as people). */
  const grantTeams = async () => {
    if (accessBusy() || blockedTeams().length === 0) return;
    setAccessBusy(true);
    try {
      await grantTeamMentionAccess({
        boardId: card()?.board_id ?? '',
        teamIds: blockedTeams().map((team) => team.teamId),
        cardId: cardIdNow(),
        body: accessBody(),
      });
      props.onTeamAccessGranted(blockedTeams().map((team) => team.teamId));
      showAccessNote(
        `Access granted — ${blockedTeams()
          .map((team) => `@${team.name}`)
          .join(', ')} can now see this board and just got your mention.`,
      );
      setBlockedTeams([]);
    } catch (error) {
      showAccessNote(errorMessage(error, 'Could not grant access'));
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
