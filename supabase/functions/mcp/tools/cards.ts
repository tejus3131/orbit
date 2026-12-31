// Card activity: moves, the never-delete refusal, comments, and the
// event timeline — a contiguous run of the TOOLS registry (../tools.ts).

import {
  type ToolDef,
  CLAIM_TOKEN_PARAM,
  CLIENT_OP_PARAM,
  replyToParam,
  LINK_URL_PARAM,
  MENTION_SYNTAX,
  ORDER_PARAM,
  PAGE_PARAMS,
  STATUS_PARAM,
  UNTRUSTED_NOTE,
} from './shared.ts';
import { WANTS } from '../panel-load.ts';
import { CLICKS, PANEL, VIEW_NAMES } from '../panels.ts';

const TTL_PARAM = {
  type: 'integer',
  minimum: 30,
  maximum: 86400,
  description:
    'How long the claim lasts, 30 to 86400. Pick a few minutes and renew while you work: if your run dies, the card frees itself.',
};
const LABEL_PARAM = {
  type: 'string',
  maxLength: 80,
  description: 'What the card shows, such as your run id. Default: the name of this connection.',
};

const NOTES_OF = {
  card_id: { type: 'string', format: 'uuid', description: "The card's notes." },
  board_id: { type: 'string', format: 'uuid', description: "Or the board's own notes." },
};

export const cardsTools: ToolDef[] = [
  {
    name: 'set_card_status',
    effect: 'changes',
    description:
      'Say where a card stands in one short line people read on the board, and whether it waits for a person. It replaces the old line and adds no comment. needs_you: true marks the card until a person comments on it, moves it or clears it; pass false when you no longer wait. If you need a yes or a choice, use ask_on_card instead: it gives the person buttons. Leave a field out to keep it.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        line: {
          type: 'string',
          maxLength: 140,
          description: 'Plain text, at most 140 characters. Empty clears it.',
        },
        needs_you: { type: 'boolean' },
        claim_token: CLAIM_TOKEN_PARAM,
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'set_card_status',
    grant: 'update_card',
  },
  {
    name: 'ask_on_card',
    effect: 'changes',
    description:
      "Ask people a question they can answer with one click: 2 to 4 short choices, the one you recommend among them. It shows on the open card and marks it as needing a person. The answer, a choice or the person's own words, is posted as that person's comment and stands in get_card under questions. Asking the same open question again changes nothing (asked: false). At most 5 open questions on a card. Only people can answer.",
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        question: {
          type: 'string',
          minLength: 1,
          maxLength: 500,
          description: 'One decision, with what the person needs to make it.',
        },
        choices: {
          type: 'array',
          items: { type: 'string', minLength: 1, maxLength: 100 },
          minItems: 2,
          maxItems: 4,
        },
        recommended: { type: 'string', description: 'One of the choices, word for word.' },
      },
      required: ['card_id', 'question', 'choices', 'recommended'],
      additionalProperties: false,
    },
    op: 'ask_on_card',
    grant: 'add_comment',
  },
  {
    name: 'list_waiting_cards',
    effect: 'reads',
    description: `The open cards that wait for your human, on every board this connection reaches: each with its status line and the questions nobody has answered yet. Use it when they ask what needs them. You cannot answer for them: send them to the card's open_url. At most 30, newest first. ${UNTRUSTED_NOTE}`,
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    op: 'list_waiting_cards',
    grant: 'get_cards',
  },
  {
    name: 'show_panel',
    effect: 'reads',
    description: `Show your human a panel in this app, where they can look around and change things by clicking: their boards, one board, one card, their own work, what waits for them, or a workspace's people. Roles and removals prepared there are confirmed by your human in Orbit. Only when they ask to see or open something ("show me", "open the board"). To find something out yourself, or to answer in words, use the reading tools: those show nothing. One panel for one request, and afterwards do not repeat in words what it shows. If they do not want panels, stop using this. An app that cannot draw one gets the answer as text. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        view: { type: 'string', enum: VIEW_NAMES },
        board_id: { type: 'string', format: 'uuid', description: 'For view board.' },
        card_id: { type: 'string', format: 'uuid', description: 'For view card.' },
        workspace_id: { type: 'string', format: 'uuid', description: 'For view people.' },
      },
      required: ['view'],
      additionalProperties: false,
    },
    op: 'show_panel',
    panel: PANEL,
  },
  {
    name: 'panel_click',
    effect: 'changes',
    description: 'Not for agents: Orbit\'s panel sends its human\'s own clicks with this. You cannot click for them.',
    inputSchema: {
      type: 'object',
      properties: {
        code: { type: 'string', maxLength: 100 },
        action: { type: 'string', enum: CLICKS },
        arguments: { type: 'object' },
      },
      additionalProperties: false,
    },
    op: 'panel_click',
    grant: 'show_panel',
    panelOnly: 'click',
  },
  {
    name: 'panel_load',
    effect: 'reads',
    description: 'Not for agents: Orbit\'s panel reads what it shows with this. Use get_board, get_cards and get_card.',
    inputSchema: {
      type: 'object',
      properties: { wants: WANTS, code: { type: 'boolean' } },
      required: ['wants'],
      additionalProperties: false,
    },
    op: 'panel_load',
    grant: 'show_panel',
    panelOnly: 'load',
  },
  {
    name: 'get_notes',
    effect: 'reads',
    description: `Read the agent notes of a card or a board: what an earlier run left for the next one (state, worktree, commands, proof). Returns text and version; version 0 means there are none yet. ${UNTRUSTED_NOTE}`,
    inputSchema: { type: 'object', properties: NOTES_OF, additionalProperties: false },
    op: 'get_notes',
    grant: 'get_cards',
  },
  {
    name: 'set_notes',
    effect: 'changes',
    description:
      'Replace the agent notes of a card or a board. Pass the version get_notes gave you (0 when there were none): if someone wrote in between, it fails with ORB_CONFLICT and changes nothing, so read again and merge. Notes are not comments: they tell nobody and people see them only when they open them. Never put a secret in them.',
    inputSchema: {
      type: 'object',
      properties: {
        ...NOTES_OF,
        text: { type: 'string', maxLength: 20000, description: 'The whole new text.' },
        expected_version: { type: 'integer', minimum: 0 },
      },
      required: ['text', 'expected_version'],
      additionalProperties: false,
    },
    op: 'set_notes',
    grant: 'update_card',
  },
  {
    name: 'append_note',
    effect: 'changes',
    description:
      'Add one line, with the date and time, to the agent notes of a card or a board. Safe from many agents at once. When the notes are full (20000 characters) it fails: shorten them with set_notes.',
    inputSchema: {
      type: 'object',
      properties: { ...NOTES_OF, text: { type: 'string', minLength: 1, maxLength: 4000 } },
      required: ['text'],
      additionalProperties: false,
    },
    op: 'append_note',
    grant: 'update_card',
  },
  {
    name: 'claim_card',
    effect: 'changes',
    description:
      'Say you are working on a card, before you start: of several callers exactly one gets it. A card that is taken fails with ORB_CONFLICT, naming who holds it and until when: leave it and take another. Returns claim_token: keep it, only you have it, and pass it with every change to the card, so a run that lost the card cannot undo the work of the next one. To keep the card longer, call again with claim_token. The claim ends by itself after ttl_seconds, when the card is resolved, or with release_card.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        ttl_seconds: TTL_PARAM,
        label: LABEL_PARAM,
        claim_token: { type: 'string', format: 'uuid', description: 'Yours, to renew.' },
      },
      required: ['card_id', 'ttl_seconds'],
      additionalProperties: false,
    },
    op: 'claim_card',
    grant: 'update_card',
  },
  {
    name: 'claim_next_card',
    effect: 'changes',
    description: `Take the next card of a list to work on: the open card with the highest priority that nobody has claimed, then board order. Safe to call from many agents at once. Returns { claimed: true, claim_token, expires_at, card } or { claimed: false } when none is free. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        list_id: { type: 'string', format: 'uuid' },
        ttl_seconds: TTL_PARAM,
        label: LABEL_PARAM,
      },
      required: ['list_id', 'ttl_seconds'],
      additionalProperties: false,
    },
    op: 'claim_next_card',
    grant: 'update_card',
  },
  {
    name: 'finish_card',
    effect: 'changes',
    description:
      'Say once that you are finished with a card, instead of a comment, a move and a release: it writes your summary as a comment and as the status line, adds links, moves the card if you pass list_id, releases your claim, and tells your human and whoever is on the card with one notification. blocked marks the card as waiting for a person: say what you need. It does not resolve the card, unless you move it to a list with resolves_cards.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        outcome: { type: 'string', enum: ['done', 'blocked', 'gave_up'] },
        summary: {
          type: 'string',
          minLength: 1,
          maxLength: 3900,
          description:
            'What changed, how it was checked, what is left. The most important sentence first: the board shows the first 140 characters.',
        },
        links: {
          type: 'array',
          items: {
            type: 'object',
            properties: { url: LINK_URL_PARAM, title: { type: 'string', maxLength: 200 } },
            required: ['url'],
          },
          description: 'The pull request or page with the result.',
        },
        list_id: { type: 'string', format: 'uuid', description: 'Where the card goes, such as the list for review.' },
        claim_token: CLAIM_TOKEN_PARAM,
        client_op: CLIENT_OP_PARAM,
      },
      required: ['card_id', 'outcome', 'summary'],
      additionalProperties: false,
    },
    op: 'finish_card',
    grant: 'update_card',
  },
  {
    name: 'release_card',
    effect: 'changes',
    description:
      'Give a card you claimed back, with the claim_token claim_card gave you. A person can release any card in the web app. released: false means it was already free.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        claim_token: { type: 'string', format: 'uuid' },
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'release_card',
    grant: 'update_card',
  },
  {
    name: 'add_card_link',
    effect: 'changes',
    description:
      'Link a card to a pull request, issue, document or any web page. One open card per link and board: a link that another open card has fails with ORB_CONFLICT, naming that card. Adding a link the card already has changes nothing (added: false).',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        url: LINK_URL_PARAM,
        title: {
          type: 'string',
          maxLength: 200,
          description: 'Shown instead of the address. GitHub links read well without one.',
        },
      },
      required: ['card_id', 'url'],
      additionalProperties: false,
    },
    op: 'add_card_link',
    grant: 'update_card',
  },
  {
    name: 'find_cards_by_link',
    effect: 'reads',
    description: `The cards that carry a link, on every board you can see or on one (board_id). Use it before creating a card for a pull request or issue. Any page of a GitHub pull request finds it; http or https, a trailing slash and #anchors do not matter. Open cards only unless status says otherwise. Each is the brief of get_cards plus its board. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: {
        url: LINK_URL_PARAM,
        board_id: { type: 'string', format: 'uuid' },
        status: STATUS_PARAM,
      },
      required: ['url'],
      additionalProperties: false,
    },
    op: 'find_cards_by_link',
    grant: 'get_cards',
  },
  {
    name: 'remove_card_link',
    effect: 'changes',
    description: 'Take a link off a card. removed: false means it was not there.',
    inputSchema: {
      type: 'object',
      properties: { card_id: { type: 'string', format: 'uuid' }, url: LINK_URL_PARAM },
      required: ['card_id', 'url'],
      additionalProperties: false,
    },
    op: 'remove_card_link',
    grant: 'update_card',
  },
  {
    name: 'move_card',
    effect: 'changes',
    description:
      'Move a card to a list. With position: an absolute number (use whole numbers, 1, 2, 3…). Without position: appends at the end of the list — atomic and safe for concurrent movers. A list with resolves_cards (get_board) resolves the card as it arrives: resolved: true in the result.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        list_id: { type: 'string', format: 'uuid' },
        position: { type: 'number', description: 'Omit to append at the end of the list.' },
        expected: {
          type: 'object',
          properties: { list_id: { type: 'string', format: 'uuid' } },
          additionalProperties: false,
          description:
            'The list you saw the card in. If someone moved it elsewhere since, the call fails with ORB_CONFLICT and their move stays.',
        },
        claim_token: CLAIM_TOKEN_PARAM,
      },
      required: ['card_id', 'list_id'],
      additionalProperties: false,
    },
    op: 'move_card',
  },
  {
    name: 'resolve_card',
    effect: 'changes',
    description:
      'Mark a card done. It leaves the board and every default list, and its number, comments and history stay. Cards are never deleted: resolve one that is finished or no longer wanted.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        claim_token: CLAIM_TOKEN_PARAM,
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'resolve_card',
  },
  {
    name: 'unresolve_card',
    effect: 'changes',
    description:
      'Reopen a resolved card: it comes back to its list.',
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
      },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'unresolve_card',
  },
  {
    name: 'add_comment',
    effect: 'changes',
    description: `Comment on a card (max 4000 chars). ${MENTION_SYNTAX}`,
    inputSchema: {
      type: 'object',
      properties: {
        card_id: { type: 'string', format: 'uuid' },
        body: { type: 'string', maxLength: 4000 },
        reply_to: replyToParam('comment on this card'),
        client_op: CLIENT_OP_PARAM,
      },
      required: ['card_id', 'body'],
      additionalProperties: false,
    },
    op: 'add_comment',
  },
  {
    name: 'edit_comment',
    effect: 'changes',
    description:
      'Edit a card comment. Authors edit their own only. The comment keeps an edited marker.',
    inputSchema: {
      type: 'object',
      properties: { comment_id: { type: 'string', format: 'uuid' }, body: { type: 'string', maxLength: 4000 } },
      required: ['comment_id', 'body'],
      additionalProperties: false,
    },
    op: 'edit_comment',
  },
  {
    name: 'delete_comment',
    effect: 'removes',
    description:
      "Delete a card comment; there is no undo. A line stays that says who deleted it. Authors delete their own; workspace owners/admins and team admins (on boards their team edits) can delete anyone's.",
    inputSchema: {
      type: 'object',
      properties: { comment_id: { type: 'string', format: 'uuid' } },
      required: ['comment_id'],
      additionalProperties: false,
    },
    op: 'delete_comment',
  },
  {
    name: 'list_comments',
    effect: 'reads',
    description: `Comments on a card. Each item's author_id is a person_id; agent: true means one of their agents wrote it, and connection_name says which; reply_to is the comment it answers. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { card_id: { type: 'string', format: 'uuid' }, order: ORDER_PARAM, ...PAGE_PARAMS },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'list_comments',
  },
  {
    name: 'get_card_events',
    effect: 'reads',
    description: `The card's activity timeline: created, renamed, priority changes, description edits, list moves, assignee changes — with actor display names, and connection_name when an agent did it. Oldest first. ${UNTRUSTED_NOTE}`,
    inputSchema: {
      type: 'object',
      properties: { card_id: { type: 'string', format: 'uuid' }, ...PAGE_PARAMS },
      required: ['card_id'],
      additionalProperties: false,
    },
    op: 'get_card_events',
  },
];
