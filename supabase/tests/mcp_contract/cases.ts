// The per-tool contract cases (card #156). Every tool in the TOOLS
// registry gets three cases against the served edge function + local
// stack:
//   happy   — valid input; the output shape is asserted
//   invalid — malformed input; the typed ORB_<CODE> error is asserted
//   scope   — out-of-scope input; ORB_OUT_OF_SCOPE is asserted (edge
//             level for account-shaped ops, DB level for entity ops)
//
// Where a tool does NOT yet meet the contract, the case carries
// `expectedFailure`: the runner executes it, records the gap, and
// reports it without failing the suite (card #156 is tests-only — the
// gaps are reported to the maintainer, not fixed here). Each note also
// says what SHOULD happen.
//
// ALL_TOOLS mirrors the TOOLS registry (supabase/functions/mcp/tools.ts,
// assembled from the tools/ domain slices; name === op for every entry). The coverage check at the bottom of
// mod.ts fails if a registry tool has no cases, and snapshots.ts fails
// if the delivered tools/list surface changes without a matching edit
// here — that is the review gate for permission-set changes.
import { assert, assertError, missingId, tokens, world, type ToolResult } from './harness.ts';

export const ALL_TOOLS: string[] = [
  'list_boards',
  'get_board',
  'get_cards',
  'get_card',
  'create_board',
  'retire_board',
  'revive_board',
  'update_board',
  'create_list',
  'update_list',
  'move_list',
  'delete_list',
  'create_card',
  'update_card',
  'list_tags',
  'create_tag',
  'rename_tag',
  'merge_tags',
  'set_card_status',
  'ask_on_card',
  'list_waiting_cards',
  'show_panel',
  'panel_click',
  'panel_load',
  'get_notes',
  'set_notes',
  'append_note',
  'claim_card',
  'claim_next_card',
  'finish_card',
  'release_card',
  'add_card_link',
  'find_cards_by_link',
  'remove_card_link',
  'move_card',
  'resolve_card',
  'unresolve_card',
  'add_comment',
  'edit_comment',
  'delete_comment',
  'list_comments',
  'get_card_events',
  'search',
  'check_mention_access',
  'grant_board_access',
  'set_board_access',
  'request_board_access',
  'answer_access_request',
  'get_me',
  'update_me',
  'list_workspaces',
  'list_workspace_members',
  'get_user',
  'list_pending_invites',
  'revoke_invite',
  'update_member_role',
  'create_workspace',
  'update_workspace',
  'list_teams',
  'create_team',
  'update_team',
  'deactivate_team',
  'reinstate_team',
  'add_team_member',
  'set_team_member_role',
  'remove_team_member',
  'post_board_message',
  'edit_board_message',
  'delete_board_message',
  'list_board_messages',
  'set_chat_level',
  'list_conversations',
  'open_direct_message',
  'create_channel',
  'get_conversation',
  'post_conversation_message',
  'list_conversation_messages',
  'edit_conversation_message',
  'delete_conversation_message',
  'mark_conversation_read',
  'set_conversation_level',
  'update_channel',
  'join_channel',
  'set_channel_person',
  'add_file',
  'finish_file',
  'get_files',
  'remove_file',
  'invite_member',
  'get_updates',
  'list_notifications',
  'mark_notification_read',
  'mark_notification_unread',
  'mark_all_notifications_read',
  'set_status',
  'set_work_hours',
  'save_status_preset',
  'delete_status_preset',
];

type Args = () => Record<string, unknown>;

type HappyCase = {
  args: Args;
  /** Defaults to the unscoped `all` connection. */
  token?: string;
  /** Set when the happy contract IS a documented refusal. */
  error?: string;
  /** Shape assertion on the op's data payload (happy cases without `error`). */
  check?: (data: Record<string, unknown>) => void;
};

type ErrorCase = {
  args: Args;
  code: string;
  /** Defaults to the unscoped `all` connection. */
  token?: string;
  /** Set when the tool does not meet the contract yet (see the header). */
  expectedFailure?: string;
};

export type ToolCases = { happy: HappyCase; invalid: ErrorCase; scope: ErrorCase };

// ── shared shape checks ────────────────────────────────────────────────────

/** What was just written names its author as the lists do: by the person. */
const byOwner = (d: Record<string, unknown>) =>
  assert(
    (d.message as Record<string, unknown>).author_id === world.ownerPerson,
    'author_id is not the person_id',
  );

const PULL = 'https://github.com/acme/app/pull/12';
/** What the conversation tools made, for the ones after them. */
const talk = { channel: '', message: '' };
/** What add_file put on the card, for the file tools after it. */
let fileId = '';
/** What claim_card gave its holder, for release_card. */
let claimToken = '';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const uuid = (data: Record<string, unknown>, key: string): string => {
  const value = data[key];
  assert(
    typeof value === 'string' && UUID.test(value),
    `data.${key} is not a uuid: ${JSON.stringify(data).slice(0, 200)}`,
  );
  return value;
};
const paged = (data: Record<string, unknown>): unknown[] => {
  const items = data.items;
  assert(Array.isArray(items), `data.items is not an array: ${JSON.stringify(data).slice(0, 200)}`);
  assert(
    data.next_cursor === null || typeof data.next_cursor === 'string',
    'data.next_cursor must be null or a string',
  );
  return items;
};

const garbageCursor = () => ({ cursor: 'not-a-cursor' });

// ── the cases ───────────────────────────────────────────────────────────────

export const CASES: Record<string, ToolCases> = {
  list_boards: {
    happy: {
      args: () => ({}),
      check: (d) => {
        paged(d);
      },
    },
    invalid: { args: garbageCursor, code: 'VALIDATION' },
    // A connection with an empty account bucket sees NO tools and NO ops.
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  get_board: {
    happy: {
      args: () => ({ board_id: world.board }),
      check: (d) => {
        const board = d.board as Record<string, unknown>;
        assert(board && board.id === world.board, 'data.board.id mismatch');
        assert(board.your_access === 'edit', 'data.board.your_access should be edit');
        assert(
          Array.isArray(d.lists) && (d.lists as unknown[]).length >= 3,
          'data.lists missing the default lists',
        );
      },
    },
    invalid: { args: () => ({ board_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ board_id: world.board2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  get_cards: {
    happy: {
      args: () => ({ list_id: world.list }),
      check: (d) => {
        const items = paged(d);
        assert(items.length >= 1, 'expected the seeded card in the list');
        const card = items[0] as Record<string, unknown>;
        assert(typeof card.number === 'number' && Array.isArray(card.tags), 'not a card brief');
        assert(
          !('description' in card) && !('client_op' in card),
          'the brief carries extra fields',
        );
      },
    },
    invalid: { args: () => ({ list_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ list_id: world.list2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  get_card: {
    happy: {
      args: () => ({ card_id: world.card }),
      check: (d) => {
        assert(d.id === world.card && d.board_id === world.board, 'get_card payload mismatch');
        assert(d.your_access === 'edit', 'get_card should say your_access');
      },
    },
    invalid: { args: () => ({}), code: 'VALIDATION' },
    scope: { args: () => ({ card_id: world.card2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  create_board: {
    happy: {
      args: () => ({ name: 'Contract throwaway board', workspace_id: world.ws1 }),
      check: (d) => {
        uuid(d, 'board_id');
      },
    },
    invalid: {
      args: () => ({ name: 'Nowhere board', workspace_id: missingId() }),
      code: 'VALIDATION',
      // The op inserts before validating the workspace: an unknown
      // workspace_id surfaces as a raw FK violation, not a typed ORB_
      // error. Expected once the op validates its argument.
      expectedFailure:
        'create_board with an unknown workspace_id raises a raw FK error instead of a typed ORB_ code',
    },
    scope: {
      args: () => ({ name: 'Far board attempt', workspace_id: world.ws2 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  retire_board: {
    happy: {
      args: () => ({ board_id: world.boardDel }),
      check: (d) => {
        // #268 — the op retires: nothing is removed, the note says so.
        assert(d.retired === true && d.board_id === world.boardDel, 'retire payload mismatch');
      },
    },
    invalid: { args: () => ({ board_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ board_id: world.board2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  revive_board: {
    happy: {
      args: () => ({ board_id: world.boardRev }),
      check: (d) => {
        assert(d.revived === true && d.board_id === world.boardRev, 'revive payload mismatch');
      },
    },
    invalid: { args: () => ({ board_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ board_id: world.board2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  update_board: {
    happy: {
      args: () => ({ board_id: world.board, description: 'contract probe description' }),
      check: (d) => {
        assert(d.description === 'contract probe description', 'update_board description mismatch');
      },
    },
    invalid: { args: () => ({ board_id: missingId(), name: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ board_id: world.board2, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  create_list: {
    happy: {
      args: () => ({ board_id: world.board, name: 'Contract throwaway list' }),
      check: (d) => {
        uuid(d, 'list_id');
      },
    },
    invalid: { args: () => ({ board_id: missingId(), name: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ board_id: world.board2, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  update_list: {
    happy: {
      args: () => ({ list_id: world.list, description: 'probe list description' }),
      check: (d) => {
        assert(d.description === 'probe list description', 'update_list description mismatch');
      },
    },
    invalid: { args: () => ({ list_id: missingId(), name: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ list_id: world.list2b, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  move_list: {
    happy: {
      args: () => ({ list_id: world.list, after_list_id: world.listDel, stack: true }),
      check: (d) => {
        const lists = d.lists as { id: string; column: number }[];
        const [above, below] = [world.listDel, world.list].map((id) =>
          lists.findIndex((l) => l.id === id),
        );
        assert(d.moved === true && below === above + 1, 'move_list did not place the list');
        assert(lists[above].column === lists[below].column, 'move_list did not stack the list');
      },
    },
    invalid: { args: () => ({ list_id: world.list, stack: true }), code: 'VALIDATION' },
    scope: {
      args: () => ({ list_id: world.list2b }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  delete_list: {
    happy: {
      args: () => ({ list_id: world.listDel }),
      check: (d) => {
        assert(d.deleted === true && d.list_id === world.listDel, 'delete_list payload mismatch');
      },
    },
    invalid: { args: () => ({ list_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ list_id: world.list2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  create_card: {
    happy: {
      args: () => ({ list_id: world.list, title: 'Contract throwaway card', priority: 'low' }),
      check: (d) => {
        uuid(d, 'card_id');
      },
    },
    invalid: {
      args: () => ({ list_id: world.list, title: 'x', priority: 'bogus' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ list_id: world.list2b, title: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  update_card: {
    happy: {
      args: () => ({
        card_id: world.card,
        title: 'Probe card',
        assignees: [world.memberPerson],
        tag_ids: [world.tagA],
      }),
      check: (d) => {
        assert(
          d.card_id === world.card && d.title === 'Probe card',
          'update_card payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ card_id: missingId(), title: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ card_id: world.card2b, title: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  list_tags: {
    happy: {
      args: () => ({ workspace_id: world.ws1 }),
      check: (d) => {
        const items = paged(d);
        assert(
          items.some((t) => (t as Record<string, unknown>).name === 'probe-a'),
          'expected the seeded tag',
        );
      },
    },
    invalid: {
      args: () => ({ workspace_id: world.ws1, cursor: 'not-a-cursor' }),
      code: 'VALIDATION',
    },
    scope: { args: () => ({ workspace_id: world.ws2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  create_tag: {
    happy: {
      args: () => ({ workspace_id: world.ws1, name: 'probe-c' }),
      check: (d) => {
        uuid(d, 'tag_id');
      },
    },
    invalid: {
      args: () => ({ workspace_id: missingId(), name: 'nowhere' }),
      code: 'VALIDATION',
      // Same gap as create_board: insert-before-validate, raw FK error.
      expectedFailure:
        'create_tag with an unknown workspace_id raises a raw FK error instead of a typed ORB_ code',
    },
    scope: {
      args: () => ({ workspace_id: world.ws2, name: 'far-attempt' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  rename_tag: {
    happy: {
      args: () => ({ tag_id: world.tagA, name: 'probe-a' }),
      check: (d) => {
        assert(d.tag_id === world.tagA && d.name === 'probe-a', 'rename_tag payload mismatch');
      },
    },
    invalid: { args: () => ({ tag_id: world.tagA, name: '' }), code: 'VALIDATION' },
    scope: {
      args: () => ({ tag_id: world.tag2b, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  merge_tags: {
    happy: {
      args: () => ({ source_tag_id: world.tagB, target_tag_id: world.tagA }),
      check: (d) => {
        assert(
          d.target_tag_id === world.tagA && d.merged_tag_id === world.tagB,
          'merge_tags payload mismatch',
        );
        assert(typeof d.cards_moved === 'number', 'merge_tags cards_moved must be a number');
      },
    },
    invalid: {
      args: () => ({ source_tag_id: missingId(), target_tag_id: world.tagA }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ source_tag_id: world.tag2b, target_tag_id: world.tag2c }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  move_card: {
    happy: {
      args: () => ({ card_id: world.card, list_id: world.listOther }),
      check: (d) => {
        assert(
          d.card_id === world.card && d.list_id === world.listOther,
          'move_card payload mismatch',
        );
        assert(typeof d.position === 'number', 'move_card position must be a number');
      },
    },
    invalid: { args: () => ({ card_id: missingId(), list_id: world.list }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ card_id: world.card2b, list_id: world.list2b }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  add_comment: {
    happy: {
      args: () => ({
        card_id: world.card,
        body: 'contract happy comment',
        reply_to: world.comment,
      }),
      check: (d) => {
        uuid(d, 'comment_id');
        byOwner(d);
      },
    },
    invalid: { args: () => ({ card_id: missingId(), body: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ card_id: world.card2b, body: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  edit_comment: {
    happy: {
      args: () => ({ comment_id: world.comment, body: 'probe comment edited' }),
      check: (d) => {
        assert(
          d.comment_id === world.comment && d.edited === true,
          'edit_comment payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ comment_id: missingId(), body: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ comment_id: world.comment2b, body: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  delete_comment: {
    happy: {
      args: () => ({ comment_id: world.comment }),
      check: (d) => {
        assert(
          d.comment_id === world.comment && d.deleted === true,
          'delete_comment payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ comment_id: missingId() }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ comment_id: world.comment2b }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  list_comments: {
    happy: {
      args: () => ({ card_id: world.card }),
      check: (d) => {
        paged(d);
      },
    },
    invalid: { args: () => ({ card_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ card_id: world.card2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  get_card_events: {
    happy: {
      args: () => ({ card_id: world.card }),
      check: (d) => {
        const items = paged(d);
        assert(items.length >= 1, 'expected the card-created event');
      },
    },
    invalid: { args: () => ({ card_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ card_id: world.card2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  search: {
    happy: {
      args: () => ({ query: 'Probe card', type: 'card' }),
      check: (d) => {
        const items = paged(d);
        assert(items.length >= 1, 'expected the seeded card in search results');
      },
    },
    invalid: { args: () => ({ query: 'x', type: 'bogus' }), code: 'VALIDATION' },
    scope: { args: () => ({ query: 'x' }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  check_mention_access: {
    happy: {
      args: () => ({ board_id: world.board, user_ids: [world.member] }),
      check: (d) => {
        assert(
          Array.isArray(d.blocked_users) && Array.isArray(d.blocked_teams),
          'blocked lists missing',
        );
        assert(
          typeof d.can_grant === 'boolean' && d.can_request === true,
          'can_grant/can_request missing',
        );
      },
    },
    invalid: {
      args: () => ({ board_id: missingId(), user_ids: [world.member] }),
      code: 'NOT_FOUND',
      // The op aggregates over the (empty) board row set and returns a
      // green result for a board that does not exist. Expected once the
      // op validates board existence.
      expectedFailure:
        'check_mention_access with an unknown board_id returns ok instead of a typed ORB_ error',
    },
    scope: {
      args: () => ({ board_id: world.board2, user_ids: [world.member] }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  grant_board_access: {
    happy: {
      args: () => ({ board_id: world.board, user_ids: [world.member] }),
      check: (d) => {
        assert(
          d.board_id === world.board && d.granted_users === 1,
          'grant_board_access should grant the member',
        );
      },
    },
    invalid: {
      args: () => ({ board_id: world.board, user_ids: [missingId()] }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ board_id: world.board2, user_ids: [world.member] }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  request_board_access: {
    happy: {
      args: () => ({ board_id: world.board, user_ids: [world.member] }),
      check: (d) => {
        assert(typeof d.asked === 'number', 'asked must be a number');
      },
    },
    invalid: {
      args: () => ({ board_id: world.board, user_ids: [missingId()] }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ board_id: world.board2, user_ids: [world.member] }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  answer_access_request: {
    happy: {
      args: () => ({ board_id: world.board, grant: false }),
      check: (d) => {
        assert(
          d.granted === false && d.board_id === world.board,
          'answer_access_request payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ board_id: missingId(), grant: true }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ board_id: world.board2, grant: false }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  get_me: {
    happy: {
      args: () => ({}),
      check: (d) => {
        const profile = d.profile as Record<string, unknown>;
        assert(
          profile?.id === world.owner && profile?.email === 'mcp-contract-owner@orbit.local',
          'get_me profile mismatch',
        );
      },
    },
    invalid: {
      args: () => ({ bogus: 'x' }),
      code: 'VALIDATION',
    },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  update_me: {
    happy: {
      args: () => ({ display_name: 'Contract Owner' }),
      check: (d) => {
        assert(d.display_name === 'Contract Owner', 'update_me display_name mismatch');
      },
    },
    invalid: {
      args: () => ({}),
      code: 'VALIDATION',
    },
    scope: { args: () => ({ display_name: 'x' }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  list_workspaces: {
    happy: {
      args: () => ({}),
      check: (d) => {
        const items = paged(d);
        assert(
          items.some((w) => (w as Record<string, unknown>).id === world.ws1),
          'expected the seeded workspace',
        );
      },
    },
    invalid: { args: garbageCursor, code: 'VALIDATION' },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  list_workspace_members: {
    happy: {
      args: () => ({ workspace_id: world.ws1 }),
      check: (d) => {
        const items = paged(d);
        assert(
          items.some((m) => (m as Record<string, unknown>).id === world.owner),
          'expected the owner in the member list',
        );
        assert(
          items.every((m) => typeof (m as Record<string, unknown>).person_id === 'string'),
          'expected every member to carry a person_id',
        );
      },
    },
    invalid: {
      args: () => ({ workspace_id: world.ws1, cursor: 'not-a-cursor' }),
      code: 'VALIDATION',
    },
    scope: { args: () => ({ workspace_id: world.ws2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  get_user: {
    happy: {
      args: () => ({ user_id: world.member }),
      check: (d) => {
        assert(
          d.id === world.member && d.display_name === 'Contract Member',
          'get_user payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ user_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ user_id: world.member }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  list_pending_invites: {
    happy: {
      args: () => ({ workspace_id: world.ws1 }),
      check: (d) => {
        paged(d);
      },
    },
    invalid: {
      args: () => ({ workspace_id: world.ws1, cursor: 'not-a-cursor' }),
      code: 'VALIDATION',
    },
    scope: { args: () => ({ workspace_id: world.ws2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  create_workspace: {
    happy: {
      args: () => ({ name: 'Contract throwaway workspace' }),
      check: (d) => {
        uuid(d, 'workspace_id');
      },
    },
    invalid: {
      args: () => ({}),
      code: 'VALIDATION',
    },
    scope: { args: () => ({ name: 'x' }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  list_teams: {
    happy: {
      args: () => ({ workspace_id: world.ws1 }),
      check: (d) => {
        const items = paged(d);
        assert(
          items.some((t) => (t as Record<string, unknown>).name === 'Probe team'),
          'expected the seeded team',
        );
      },
    },
    invalid: {
      args: () => ({ workspace_id: world.ws1, cursor: 'not-a-cursor' }),
      code: 'VALIDATION',
    },
    scope: { args: () => ({ workspace_id: world.ws2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  create_team: {
    happy: {
      args: () => ({ workspace_id: world.ws1, name: 'Probe team two' }),
      check: (d) => {
        uuid(d, 'team_id');
      },
    },
    invalid: {
      args: () => ({ workspace_id: missingId(), name: 'x' }),
      code: 'FORBIDDEN',
      // A missing workspace is refused by the database, but with its
      // raw error instead of the typed FORBIDDEN.
      expectedFailure:
        'create_team with an unknown workspace_id raises a raw database error instead of a typed ORB_ code',
    },
    scope: {
      args: () => ({ workspace_id: world.ws2, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  update_team: {
    happy: {
      args: () => ({ team_id: world.team, name: 'Probe team' }),
      check: (d) => {
        assert(d.team_id === world.team && d.name === 'Probe team', 'update_team payload mismatch');
      },
    },
    invalid: { args: () => ({ team_id: missingId(), name: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ team_id: world.team2b, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  add_team_member: {
    happy: {
      args: () => ({ team_id: world.team, user_id: world.member }),
      check: (d) => {
        assert(
          d.team_id === world.team && d.user_id === world.member && d.role === 'member',
          'add_team_member payload mismatch',
        );
      },
    },
    invalid: {
      args: () => ({ team_id: missingId(), user_id: world.member }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ team_id: world.team2b, user_id: world.member }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  remove_team_member: {
    happy: {
      args: () => ({ team_id: world.team, user_id: world.member }),
      check: (d) => {
        assert(
          d.team_id === world.team && d.user_id === world.member && d.removed === true,
          'remove_team_member payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ team_id: missingId(), user_id: world.member }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ team_id: world.team2b, user_id: world.member }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  post_board_message: {
    happy: {
      args: () => ({
        board_id: world.board,
        body: 'contract happy message',
        reply_to: world.message,
      }),
      check: (d) => {
        uuid(d, 'message_id');
        byOwner(d);
      },
    },
    invalid: { args: () => ({ board_id: missingId(), body: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ board_id: world.board2, body: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  edit_board_message: {
    happy: {
      args: () => ({ message_id: world.message, body: 'probe message edited' }),
      check: (d) => {
        assert(
          d.message_id === world.message && d.edited === true,
          'edit_board_message payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ message_id: missingId(), body: 'x' }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ message_id: world.message2b, body: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  delete_board_message: {
    happy: {
      args: () => ({ message_id: world.message }),
      check: (d) => {
        assert(
          d.message_id === world.message && d.deleted === true,
          'delete_board_message payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ message_id: missingId() }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ message_id: world.message2b }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  list_board_messages: {
    happy: {
      args: () => ({ board_id: world.board }),
      check: (d) => {
        paged(d);
      },
    },
    invalid: { args: () => ({ board_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ board_id: world.board2 }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  invite_member: {
    happy: {
      args: () => ({ workspace_id: world.ws1, email: 'contract-invitee@orbit.local' }),
      check: (d) => {
        assert(
          typeof d.invite_path === 'string' && (d.invite_path as string).startsWith('/'),
          'invite_path missing',
        );
      },
    },
    invalid: {
      args: () => ({ workspace_id: missingId(), email: 'x@orbit.local' }),
      code: 'NOT_FOUND',
      // Same insert-before-validate gap: an unknown workspace_id
      // surfaces as a raw FK violation.
      expectedFailure:
        'invite_member with an unknown workspace_id raises a raw FK error instead of a typed ORB_ code',
    },
    scope: {
      args: () => ({ workspace_id: world.ws2, email: 'far-invitee@orbit.local' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  get_updates: {
    happy: {
      args: () => ({}),
      check: (d) => {
        assert(Array.isArray(d.items) && typeof d.position === 'string', 'get_updates payload');
      },
    },
    invalid: { args: () => ({ done: 'yesterday' }), code: 'VALIDATION' },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  // Private talk is ticked by name: `all`, which may do everything from before
  // permission lists, was never asked and is refused (0183).
  list_conversations: {
    happy: {
      token: 'readOnly',
      args: () => ({ workspace_id: world.ws1 }),
      check: (d) => {
        paged(d);
      },
    },
    invalid: { token: 'readOnly', args: () => ({ cursor: 'nonsense' }), code: 'VALIDATION' },
    scope: { args: () => ({ workspace_id: world.ws1 }), code: 'OUT_OF_SCOPE' },
  },
  open_direct_message: {
    happy: {
      token: 'readOnly',
      args: () => ({ workspace_id: world.ws1, person_ids: [world.memberPerson] }),
      check: (d) => {
        uuid(d, 'conversation_id');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ workspace_id: world.ws1, person_ids: [missingId()] }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ workspace_id: world.ws1, person_ids: [world.memberPerson] }),
      code: 'OUT_OF_SCOPE',
    },
  },
  create_channel: {
    happy: {
      token: 'readOnly',
      args: () => ({ workspace_id: world.ws1, name: 'probe channel' }),
      check: (d) => {
        talk.channel = uuid(d, 'conversation_id');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ workspace_id: world.ws1, name: ' ' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ workspace_id: world.ws1, name: 'probe channel' }),
      code: 'OUT_OF_SCOPE',
    },
  },
  get_conversation: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel }),
      check: (d) => {
        assert(
          (d.people as unknown[]).length === 1 && d.name === 'probe channel',
          'not the channel',
        );
        assert(String(d.open_url).endsWith(`/c/${talk.channel}`), 'no link to it');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: missingId() }),
      code: 'NOT_FOUND',
    },
    scope: { args: () => ({ conversation_id: talk.channel }), code: 'OUT_OF_SCOPE' },
  },
  join_channel: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel }),
      check: (d) => {
        assert(d.joined === true, 'not joined');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: missingId() }),
      code: 'NOT_FOUND',
    },
    scope: { args: () => ({ conversation_id: talk.channel }), code: 'OUT_OF_SCOPE' },
  },
  update_channel: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel, topic: 'probing' }),
      check: (d) => {
        assert(d.topic === 'probing', 'topic not changed');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel, name: '' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ conversation_id: talk.channel, topic: 'probing' }),
      code: 'OUT_OF_SCOPE',
    },
  },
  set_channel_person: {
    happy: {
      token: 'readOnly',
      args: () => ({
        conversation_id: talk.channel,
        person_id: world.memberPerson,
        access: 'post',
      }),
      check: (d) => {
        assert(d.access === 'post', 'not added');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel, person_id: missingId(), access: 'post' }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({
        conversation_id: talk.channel,
        person_id: world.memberPerson,
        access: 'post',
      }),
      code: 'OUT_OF_SCOPE',
    },
  },
  post_conversation_message: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel, body: 'probe talk' }),
      check: (d) => {
        talk.message = uuid(d, 'message_id');
        byOwner(d);
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: missingId(), body: 'x' }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ conversation_id: talk.channel, body: 'probe talk' }),
      code: 'OUT_OF_SCOPE',
    },
  },
  list_conversation_messages: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel }),
      check: (d) => {
        const items = paged(d);
        assert(
          items[0]!.body === 'probe talk' && items[0]!.agent === true,
          'the message is not there',
        );
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: missingId() }),
      code: 'NOT_FOUND',
    },
    scope: { args: () => ({ conversation_id: talk.channel }), code: 'OUT_OF_SCOPE' },
  },
  mark_conversation_read: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel }),
      check: (d) => {
        assert(d.read_to_seq === 1, 'not read to the end');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: missingId() }),
      code: 'NOT_FOUND',
    },
    scope: { args: () => ({ conversation_id: talk.channel }), code: 'OUT_OF_SCOPE' },
  },
  set_conversation_level: {
    happy: {
      token: 'readOnly',
      args: () => ({ conversation_id: talk.channel, level: 'all' }),
      check: (d) => {
        assert(d.level === 'all', 'level not set');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ conversation_id: missingId(), level: 'all' }),
      code: 'NOT_FOUND',
    },
    scope: { args: () => ({ conversation_id: talk.channel, level: 'all' }), code: 'OUT_OF_SCOPE' },
  },
  edit_conversation_message: {
    happy: {
      token: 'readOnly',
      args: () => ({ message_id: talk.message, body: 'probe talk, better' }),
      check: (d) => {
        assert(d.edited === true, 'not edited');
      },
    },
    invalid: {
      token: 'readOnly',
      args: () => ({ message_id: missingId(), body: 'x' }),
      code: 'NOT_FOUND',
    },
    scope: {
      args: () => ({ message_id: talk.message, body: 'probe talk, better' }),
      code: 'OUT_OF_SCOPE',
    },
  },
  delete_conversation_message: {
    happy: {
      token: 'readOnly',
      args: () => ({ message_id: talk.message }),
      check: (d) => {
        assert(d.deleted === true, 'not deleted');
      },
    },
    invalid: { token: 'readOnly', args: () => ({ message_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ message_id: talk.message }), code: 'OUT_OF_SCOPE' },
  },
  add_file: {
    happy: {
      args: () => ({
        card_id: world.card,
        on_card: true,
        name: 'plan.pdf',
        mime: 'application/pdf',
        content_base64: btoa('%PDF-1.4'),
      }),
      check: (d) => {
        fileId = uuid(d, 'file_id');
        assert(d.reference === `[plan.pdf](file:${fileId})`, 'no reference to write');
      },
    },
    invalid: {
      args: () => ({ card_id: world.card, name: 'run.exe', mime: 'application/x-exe', size: 5 }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ card_id: world.card2b, name: 'a.pdf', mime: 'application/pdf', size: 5 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  finish_file: {
    happy: {
      args: () => ({ file_id: fileId }),
      check: (d) => {
        assert(d.file_id === fileId, 'finishing twice changes nothing');
      },
    },
    invalid: { args: () => ({}), code: 'VALIDATION' },
    scope: { args: () => ({ file_id: fileId }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  get_files: {
    happy: {
      args: () => ({ card_id: world.card }),
      check: (d) => {
        const items = d.items as Record<string, unknown>[];
        assert(items.length === 1 && items[0]!.file_id === fileId, 'the file is not on the card');
        assert(/^https?:/.test(String(items[0]!.download_url)), 'no address to read it at');
      },
    },
    invalid: { args: () => ({}), code: 'VALIDATION' },
    scope: { args: () => ({ card_id: world.card }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  remove_file: {
    happy: {
      args: () => ({ file_id: fileId }),
      check: (d) => {
        assert(d.removed === true, 'not removed');
      },
    },
    invalid: { args: () => ({}), code: 'VALIDATION' },
    scope: { args: () => ({ file_id: fileId }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  list_notifications: {
    happy: {
      args: () => ({}),
      check: (d) => {
        const items = paged(d);
        assert(
          items.some((n) => (n as Record<string, unknown>).id === world.notification),
          'expected the seeded notification',
        );
      },
    },
    invalid: { args: garbageCursor, code: 'VALIDATION' },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  mark_notification_read: {
    happy: {
      args: () => ({ notification_id: world.notification }),
      check: (d) => {
        assert(
          d.notification_id === world.notification && d.seen === true,
          'mark_notification_read payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ notification_id: missingId() }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ notification_id: world.notification }),
      token: 'none',
      code: 'OUT_OF_SCOPE',
    },
  },
  mark_notification_unread: {
    happy: {
      args: () => ({ notification_id: world.notification }),
      check: (d) => {
        assert(
          d.notification_id === world.notification && d.seen === false,
          'mark_notification_unread payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ notification_id: missingId() }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ notification_id: world.notification }),
      token: 'none',
      code: 'OUT_OF_SCOPE',
    },
  },
  mark_all_notifications_read: {
    happy: {
      args: () => ({}),
      check: (d) => {
        assert(typeof d.marked === 'number' && (d.marked as number) >= 0, 'marked count missing');
      },
    },
    invalid: {
      args: () => ({ bogus: 'x' }),
      code: 'VALIDATION',
    },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  set_status: {
    happy: {
      args: () => ({ emoji: '🚀', label: 'heads down' }),
      check: (d) => {
        assert(d.emoji === '🚀' && d.label === 'heads down', 'set_status payload mismatch');
      },
    },
    invalid: {
      args: () => ({ emoji: 'this-emoji-is-far-too-long' }),
      // Enforced at the edge-function boundary (#225): the schema's
      // maxLength is the contract, and an over-long value is refused
      // with ORB_VALIDATION instead of round-tripping.
      code: 'VALIDATION',
    },
    scope: { args: () => ({ emoji: '🚀', label: 'x' }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  set_card_status: {
    happy: {
      args: () => ({ card_id: world.card, line: 'Waiting for review', needs_you: true }),
      check: (d) =>
        assert(d.status_line === 'Waiting for review' && d.needs_you === true, 'status mismatch'),
    },
    invalid: { args: () => ({ card_id: world.card, line: 'x'.repeat(141) }), code: 'VALIDATION' },
    scope: {
      args: () => ({ card_id: world.card2b, line: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  ask_on_card: {
    happy: {
      args: () => ({
        card_id: world.card,
        question: 'Ship it?',
        choices: ['Yes', 'No'],
        recommended: 'Yes',
      }),
      check: (d) => assert(d.asked === true && UUID.test(String(d.question_id)), 'not asked'),
    },
    invalid: {
      args: () => ({
        card_id: world.card,
        question: 'Ship it?',
        choices: ['Yes', 'No'],
        recommended: 'Maybe',
      }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({
        card_id: world.card2b,
        question: 'Ship it?',
        choices: ['Yes', 'No'],
        recommended: 'Yes',
      }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  list_waiting_cards: {
    happy: {
      args: () => ({}),
      check: (d) => {
        const card = (d.items as Record<string, unknown>[]).find((c) => c.id === world.card);
        assert(card && Array.isArray(card.questions), 'the card just asked about is missing');
      },
    },
    invalid: { args: () => ({ board_id: world.board }), code: 'VALIDATION' },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  show_panel: {
    happy: {
      args: () => ({ view: 'card', card_id: world.card }),
      check: (d) => {
        assert(d.view === 'card' && d.id === world.card, 'show_panel should answer with the card');
      },
    },
    invalid: { args: () => ({ view: 'board' }), code: 'VALIDATION' },
    scope: {
      args: () => ({ view: 'board', board_id: world.board2 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  panel_click: {
    // Without the person's tick nobody gets a code, not even a connection from
    // before permission lists. With it: "a click in the panel" in mod.ts.
    happy: { args: () => ({}), error: 'OUT_OF_SCOPE' },
    invalid: { args: () => ({ action: 'retire_board' }), code: 'VALIDATION' },
    scope: { args: () => ({}), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  panel_load: {
    happy: { args: () => ({ wants: [{ view: 'board', board_id: world.board }], code: true }) },
    invalid: { args: () => ({ wants: Array(7).fill({ view: 'boards' }) }), code: 'VALIDATION' },
    scope: { args: () => ({ wants: [{ view: 'boards' }] }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  get_notes: {
    happy: {
      args: () => ({ card_id: world.card }),
      check: (d) => assert(d.version === 0 && d.text === '', 'notes before any were written'),
    },
    invalid: { args: () => ({}), code: 'VALIDATION' },
    scope: { args: () => ({ card_id: world.card }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  set_notes: {
    happy: {
      args: () => ({ card_id: world.card, text: 'state: started', expected_version: 0 }),
      check: (d) => assert(d.version === 1, 'the first version is 1'),
    },
    invalid: {
      args: () => ({ card_id: world.card, text: 'again', expected_version: 0 }),
      code: 'CONFLICT',
    },
    scope: {
      args: () => ({ card_id: world.card2b, text: 'x', expected_version: 0 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  append_note: {
    happy: {
      args: () => ({ board_id: world.board, text: 'a board note' }),
      check: (d) => assert(typeof d.version === 'number', 'no version'),
    },
    invalid: { args: () => ({ card_id: world.card, text: '  ' }), code: 'VALIDATION' },
    scope: {
      args: () => ({ card_id: world.card2b, text: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  add_card_link: {
    happy: {
      args: () => ({ card_id: world.card, url: PULL }),
      check: (d) => {
        const links = d.links as { url: string }[];
        assert(d.added === true && links.length === 1 && links[0]!.url === PULL, 'no link added');
      },
    },
    invalid: {
      args: () => ({ card_id: world.card, url: 'javascript:alert(1)' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ card_id: world.card2b, url: PULL }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  find_cards_by_link: {
    happy: {
      args: () => ({ url: `${PULL}/files` }),
      check: (d) => {
        const items = paged(d) as Record<string, unknown>[];
        assert(items.length === 1 && items[0]!.id === world.card, 'the linked card was not found');
        assert(items[0]!.board_id === world.board, 'the find does not say which board');
      },
    },
    invalid: { args: () => ({ url: 'not a link' }), code: 'VALIDATION' },
    scope: {
      args: () => ({ url: PULL, board_id: world.board2 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  remove_card_link: {
    happy: {
      args: () => ({ card_id: world.card, url: PULL }),
      check: (d) => {
        assert(d.removed === true && (d.links as unknown[]).length === 0, 'the link stayed');
      },
    },
    invalid: { args: () => ({ card_id: missingId(), url: PULL }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ card_id: world.card2b, url: PULL }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  claim_card: {
    happy: {
      args: () => ({ card_id: world.card, ttl_seconds: 60, label: 'contract run' }),
      check: (d) => {
        claimToken = uuid(d, 'claim_token');
        assert(d.renewed === false && typeof d.expires_at === 'string', 'claim payload mismatch');
      },
    },
    invalid: { args: () => ({ card_id: world.card, ttl_seconds: 5 }), code: 'VALIDATION' },
    scope: {
      args: () => ({ card_id: world.card2b, ttl_seconds: 60 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  finish_card: {
    happy: {
      args: () => ({
        card_id: world.card,
        outcome: 'done',
        // No token: the claim stays for release_card below.
        summary: 'Contract run is through.',
      }),
      check: (d) => {
        uuid(d, 'comment_id');
        assert(d.moved === false && d.resolved === false, 'finish_card moved a card unasked');
      },
    },
    invalid: {
      args: () => ({ card_id: world.card, outcome: 'maybe', summary: 'x' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ card_id: world.card2b, outcome: 'done', summary: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  release_card: {
    happy: {
      args: () => ({ card_id: world.card, claim_token: claimToken }),
      check: (d) => {
        assert(d.released === true, 'the holder could not release');
      },
    },
    invalid: { args: () => ({ card_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ card_id: world.card2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  claim_next_card: {
    happy: {
      args: () => ({ list_id: world.list, ttl_seconds: 60 }),
      check: (d) => {
        assert(d.claimed === true, 'no card was claimed');
        uuid(d, 'claim_token');
        assert(typeof (d.card as Record<string, unknown>).title === 'string', 'no card brief');
      },
    },
    invalid: { args: () => ({ list_id: missingId(), ttl_seconds: 60 }), code: 'NOT_FOUND' },
    scope: {
      args: () => ({ list_id: world.list2b, ttl_seconds: 60 }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  resolve_card: {
    happy: {
      args: () => ({ card_id: world.cardOther }),
      check: (d) => {
        assert(
          d.card_id === world.cardOther && d.resolved === true,
          'resolve_card payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ card_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ card_id: world.card2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  unresolve_card: {
    happy: {
      args: () => ({ card_id: world.cardOther }),
      check: (d) => {
        assert(
          d.card_id === world.cardOther && d.resolved === false,
          'unresolve_card payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ card_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ card_id: world.card2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  set_board_access: {
    happy: {
      args: () => ({ board_id: world.board, user_id: world.member, access: 'view' }),
      check: (d) => {
        assert(
          d.user_id === world.member && d.access === 'view',
          'set_board_access payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ board_id: world.board, user_id: world.member }), code: 'VALIDATION' },
    scope: {
      args: () => ({ board_id: world.board2, user_id: world.member, access: 'view' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  revoke_invite: {
    happy: {
      args: () => ({ invite_id: world.invite }),
      check: (d) => {
        assert(
          d.invite_id === world.invite && d.revoked === true,
          'revoke_invite payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ invite_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ invite_id: world.invite2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  update_member_role: {
    happy: {
      args: () => ({ workspace_id: world.ws1, user_id: world.member, role: 'member' }),
      check: (d) => {
        assert(
          d.user_id === world.member && d.role === 'member',
          'update_member_role payload mismatch',
        );
      },
    },
    invalid: {
      args: () => ({ workspace_id: world.ws1, user_id: world.owner, role: 'member' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ workspace_id: world.ws2, user_id: world.member, role: 'member' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  update_workspace: {
    happy: {
      args: () => ({ workspace_id: world.ws1, board_creation: 'everyone' }),
      check: (d) => {
        assert(
          d.workspace_id === world.ws1 && d.board_creation === 'everyone',
          'update_workspace payload mismatch',
        );
      },
    },
    invalid: {
      args: () => ({ workspace_id: world.ws1, board_creation: 'nobody' }),
      code: 'VALIDATION',
    },
    scope: {
      args: () => ({ workspace_id: world.ws2, name: 'x' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  deactivate_team: {
    happy: {
      args: () => ({ team_id: world.teamDel }),
      check: (d) => {
        assert(
          d.team_id === world.teamDel && d.deactivated === true,
          'deactivate_team payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ team_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ team_id: world.team2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  reinstate_team: {
    happy: {
      args: () => ({ team_id: world.teamDel }),
      check: (d) => {
        assert(
          d.team_id === world.teamDel && d.reinstated === true,
          'reinstate_team payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ team_id: missingId() }), code: 'NOT_FOUND' },
    scope: { args: () => ({ team_id: world.team2b }), token: 'readOnly', code: 'OUT_OF_SCOPE' },
  },
  set_team_member_role: {
    happy: {
      args: () => ({ team_id: world.team, user_id: world.member, role: 'admin' }),
      check: (d) => {
        assert(
          d.user_id === world.member && d.role === 'admin',
          'set_team_member_role payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ team_id: world.team, user_id: world.member }), code: 'VALIDATION' },
    scope: {
      args: () => ({ team_id: world.team2b, user_id: world.member, role: 'admin' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  set_chat_level: {
    happy: {
      args: () => ({ board_id: world.board, level: 'direct' }),
      check: (d) => {
        assert(
          d.board_id === world.board && d.level === 'direct',
          'set_chat_level payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ board_id: world.board, level: 'loud' }), code: 'VALIDATION' },
    scope: {
      args: () => ({ board_id: world.board2, level: 'direct' }),
      token: 'readOnly',
      code: 'OUT_OF_SCOPE',
    },
  },
  set_work_hours: {
    happy: {
      args: () => ({ start: '09:00', end: '17:30', workdays: [1, 2] }),
      check: (d) => {
        assert(
          d.work_start === '09:00' && d.work_end === '17:30',
          'set_work_hours payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ start: '9am' }), code: 'VALIDATION' },
    scope: { args: () => ({ start: '09:00' }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  save_status_preset: {
    happy: {
      args: () => ({ emoji: '🎧', label: 'Focus', dnd: true }),
      check: (d) => {
        assert(
          Array.isArray(d.presets) && d.presets.length === 1,
          'save_status_preset payload mismatch',
        );
      },
    },
    invalid: { args: () => ({ emoji: '🎧' }), code: 'VALIDATION' },
    scope: { args: () => ({ emoji: '🎧', label: 'x' }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
  delete_status_preset: {
    happy: {
      args: () => ({ index: 0 }),
      check: (d) => {
        assert(
          Array.isArray(d.presets) && d.presets.length === 0,
          'delete_status_preset payload mismatch',
        );
      },
    },
    invalid: { args: () => ({}), code: 'VALIDATION' },
    scope: { args: () => ({ index: 0 }), token: 'none', code: 'OUT_OF_SCOPE' },
  },
};

// ── runtime sanity for the table itself ───────────────────────────────────

export function assertTableCoversRegistry(): string[] {
  const problems: string[] = [];
  for (const tool of ALL_TOOLS) {
    if (!CASES[tool]) problems.push(`${tool}: no contract cases`);
  }
  for (const tool of Object.keys(CASES)) {
    if (!ALL_TOOLS.includes(tool))
      problems.push(`${tool}: cases exist but the tool is not in the registry`);
  }
  return problems;
}
