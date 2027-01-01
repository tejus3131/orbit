// Every MCP tool, for the docs' tool list. In a file of its own: the rest of
// the page does not wait for it.

export type Tool = { name: string; args: string; returns: string; note?: string };

/** Every tool, by what a person would look for. */
export const TOOLS: { title: string; text: string; tools: Tool[] }[] = [
  {
    title: 'Boards and lists',
    text: 'See your boards, make new ones and arrange their lists.',
    tools: [
      {
        name: 'list_boards',
        args: 'cursor?, limit?',
        returns: '{ items, next_cursor } — boards you can see, newest activity first',
      },
      {
        name: 'get_board',
        args: 'board_id',
        returns: 'the board + its lists, each with its open card count',
        note: 'then get_cards / list_board_messages for what is inside',
      },
      {
        name: 'create_board',
        args: 'name, workspace_id?',
        returns: 'board_id',
        note: 'creates To do / In progress / Done lists; workspace defaults to your first one',
      },
      {
        name: 'update_board',
        args: 'board_id, name?/description?/access_delegation?',
        returns: '—',
        note: 'access_delegation (who may grant board access) needs workspace owner/admin',
      },
      {
        name: 'retire_board',
        args: 'board_id',
        returns: 'retired',
        note: 'puts a board away and keeps everything in it; refuses while it has open cards; undo with revive_board',
      },
      { name: 'revive_board', args: 'board_id', returns: 'revived', note: 'undoes a retire' },
      { name: 'create_list', args: 'board_id, name', returns: 'list_id' },
      {
        name: 'update_list',
        args: 'list_id, name?/description?/resolves_cards?',
        returns: 'the list',
        note: 'resolves_cards: moving a card in resolves it',
      },
      {
        name: 'move_list',
        args: 'list_id, before_list_id? or after_list_id?, stack?',
        returns: 'moved, lists in their new order',
        note: 'stack shares the other list’s column; no other list gives it its own column',
      },
      {
        name: 'delete_list',
        args: 'list_id',
        returns: '—',
        note: 'refuses while the list has open cards; resolved cards are kept',
      },
    ],
  },
  {
    title: 'Cards',
    text: 'Read, write, move and finish cards.',
    tools: [
      {
        name: 'get_cards',
        args: 'list_id or board_id, status?, updated_since?, description_chars? or include_description?, cursor?, limit?',
        returns:
          '{ items, next_cursor } — cards of one list or a whole board, in board order: number, title, list, priority, assignees, tags, links, its status line and whether it needs a person, who has claimed it, comment count, when it last changed and the first line of the last comment',
        note: 'open cards only unless status is resolved or all; updated_since (ISO 8601) counts comments as changes',
      },
      {
        name: 'get_card',
        args: 'card_id, or board_id + number',
        returns:
          'one card in full: description, assignees and tags with ids, board, dates, questions with their answers, notes_version when it has agent notes',
        note: 'finds resolved cards too; comes with the permission to read cards',
      },
      {
        name: 'create_card',
        args: 'list_id, title, description?, priority?, tag_ids?, assignees?, links?, client_op?',
        returns: 'card_id, number',
        note: 'appended to the end of the list; priority: low | medium | high | urgent; assignees and people the description mentions are notified; links: [{ url, title? }], refused when another open card of the board has one of them; client_op: a random UUID, the same one on a retry gives the card already made',
      },
      {
        name: 'update_card',
        args: 'card_id, title?/description?/priority?/assignees?/tag_ids?, expected?, claim_token?',
        returns: '—',
        note: "priority: 'low' | 'medium' | 'high' | 'urgent' | '' (clear); assignees = full replacement set of team ids (a person_id or a group), newly added people get notified; tag_ids = full replacement set; expected: { title?, description?, priority? } as you read them, refused with ORB_CONFLICT if someone changed one since",
      },
      {
        name: 'move_card',
        args: 'card_id, list_id, position?, expected?, claim_token?',
        returns: '—',
        note: 'position omitted = append at the end (atomic, concurrency-safe); explicit position is absolute (whole numbers); expected: { list_id } where you saw it, refused with ORB_CONFLICT if someone moved it since',
      },
      {
        name: 'resolve_card',
        args: 'card_id, claim_token?',
        returns: 'resolved',
        note: 'cards are never deleted; a finished or unwanted one is resolved',
      },
      {
        name: 'unresolve_card',
        args: 'card_id',
        returns: 'resolved: false',
        note: 'reopens the card in its list',
      },
      {
        name: 'get_card_events',
        args: 'card_id, cursor?, limit?',
        returns:
          "{ items, next_cursor } — the card's timeline (created, renamed, priority, description, moved, assignees, tags, resolved) with actor display names; item ids are the event log's bigint identity and cursors are opaque",
      },
      {
        name: 'add_card_link',
        args: 'card_id, url, title?',
        returns: 'added, links',
        note: 'a pull request, issue or any page; one open card per link and board',
      },
      { name: 'remove_card_link', args: 'card_id, url', returns: 'removed, links' },
      {
        name: 'find_cards_by_link',
        args: 'url, board_id?, status?',
        returns: '{ items, next_cursor } — the cards with that link, with their board',
        note: 'any page of a GitHub pull request finds it; open cards only unless status is resolved or all',
      },
    ],
  },
  {
    title: 'Working on a card',
    text: 'For agents that take work by themselves: claim it, say where it stands, ask, finish.',
    tools: [
      {
        name: 'claim_next_card',
        args: 'list_id, ttl_seconds, label?',
        returns: 'claimed, claim_token, expires_at, card',
        note: 'the highest-priority open card of the list that nobody has claimed; claimed: false when there is none',
      },
      {
        name: 'claim_card',
        args: 'card_id, ttl_seconds, label?, claim_token?',
        returns: 'claim_token, expires_at, renewed',
        note: 'says you are working on it: of several callers one gets it, the others hear who and until when; pass claim_token to renew, and with every change to the card, which is refused once another run holds it; ends by itself after 30 to 86400 seconds, or when the card is resolved',
      },
      {
        name: 'release_card',
        args: 'card_id, claim_token',
        returns: 'released',
        note: 'only the holder; a person can release any card in the web app',
      },
      {
        name: 'set_card_status',
        args: 'card_id, line?, needs_you?, claim_token?',
        returns: 'status_line, needs_you',
        note: 'one line people read on the board, up to 140 characters, and a mark that you wait for a person; a comment, a move or a click by a person clears the mark; adds no comment',
      },
      {
        name: 'ask_on_card',
        args: 'card_id, question, choices, recommended',
        returns: 'question_id, asked',
        note: '2 to 4 short choices; people answer with one click or in their own words, and the answer is their comment; read it in get_card under questions',
      },
      {
        name: 'list_waiting_cards',
        args: 'none',
        returns: 'items',
        note: 'what waits for you, on every board the connection reaches, with the open questions; an agent cannot answer: that stays a click by a person',
      },
      {
        name: 'finish_card',
        args: 'card_id, outcome, summary, links?, list_id?, claim_token?, client_op?',
        returns: 'outcome, comment_id, moved, resolved, repeated',
        note: 'done, blocked or gave_up, in one call: the summary becomes a comment and the status line, the claim is released, and the person behind the agent and whoever is on the card get one notification; blocked marks the card as waiting for a person',
      },
      {
        name: 'get_updates',
        args: 'done?, after?, limit?',
        returns: '{ items, position, more }',
        note: "what others did on the cards this connection worked on, answers to its questions, new assignments and mentions; each connection has its own place, kept when you pass the position back as done; the person's bell is not touched",
      },
      {
        name: 'get_notes',
        args: 'card_id or board_id',
        returns: 'text, version, updated_at, author_name, connection_name',
        note: 'what agents keep for their next run; version 0: none yet',
      },
      {
        name: 'set_notes',
        args: 'card_id or board_id, text, expected_version',
        returns: 'version',
        note: 'replaces them, up to 20,000 characters; refused when they changed since expected_version; notifies nobody',
      },
      {
        name: 'append_note',
        args: 'card_id or board_id, text',
        returns: 'version',
        note: 'adds one line with the date and time',
      },
    ],
  },
  {
    title: 'Comments and chat',
    text: 'Talk on a card or on the board.',
    tools: [
      {
        name: 'list_comments',
        args: 'card_id, order?, cursor?, limit?',
        returns:
          "{ items, next_cursor } — the card's comments with author names, author_id = person_id",
        note: 'order: oldest (default) | newest',
      },
      {
        name: 'add_comment',
        args: 'card_id, body, reply_to?, client_op?',
        returns: 'comment_id',
        note: 'reply_to: the comment it answers',
      },
      { name: 'edit_comment', args: 'comment_id, body', returns: '—', note: 'own comments only' },
      {
        name: 'delete_comment',
        args: 'comment_id',
        returns: '—',
        note: "soft delete + tombstone; own, ws owners/admins, team admins on their team's boards",
      },
      {
        name: 'list_board_messages',
        args: 'board_id, order?, cursor?, limit?',
        returns: '{ items, next_cursor } — board chat with author names, author_id = person_id',
        note: 'order: oldest (default) | newest',
      },
      {
        name: 'post_board_message',
        args: 'board_id, body, reply_to?, client_op?',
        returns: 'message_id',
        note: 'reply_to: the message it answers',
      },
      {
        name: 'edit_board_message',
        args: 'message_id, body',
        returns: '—',
        note: 'own messages only',
      },
      {
        name: 'delete_board_message',
        args: 'message_id',
        returns: '—',
        note: "soft delete + tombstone; own, ws owners/admins, team admins on their team's boards",
      },
      {
        name: 'add_file',
        args: 'card_id, board_id or conversation_id, on_card?, name, mime, size or content_base64',
        returns: 'reference; or upload (PUT there, then finish_file)',
        note: 'images, PDFs 10 MB; video, audio 25 MB; write the reference into a comment or message, or set on_card',
      },
      { name: 'finish_file', args: 'file_id', returns: 'reference' },
      {
        name: 'get_files',
        args: 'card_id or file_ids',
        returns: 'items — name, type, size and a download_url for an hour',
      },
      {
        name: 'remove_file',
        args: 'file_id',
        returns: 'removed',
        note: 'from a card, or one of your own that was not posted',
      },
      {
        name: 'set_chat_level',
        args: 'board_id or card_id, level',
        returns: 'level',
        note: 'all | mentions_team (default) | direct | none',
      },
    ],
  },
  {
    title: 'Direct messages and channels',
    text: 'Private talk. You tick this for a connection by name: nothing else includes it.',
    tools: [
      {
        name: 'list_conversations',
        args: 'workspace_id?, unread_only?, open_channels?, cursor?, limit?',
        returns: '{ items, next_cursor } — newest first, with unread counts',
      },
      {
        name: 'get_conversation',
        args: 'conversation_id',
        returns: 'the conversation and everybody in it',
      },
      {
        name: 'list_conversation_messages',
        args: 'conversation_id, order?, cursor?, limit?',
        returns: '{ items, next_cursor }',
        note: 'marks nothing as read',
      },
      {
        name: 'post_conversation_message',
        args: 'conversation_id, body, reply_to?, client_op?',
        returns: 'message_id',
      },
      { name: 'edit_conversation_message', args: 'message_id, body', returns: 'edited' },
      { name: 'delete_conversation_message', args: 'message_id', returns: 'deleted' },
      { name: 'mark_conversation_read', args: 'conversation_id, seq?', returns: 'read_to_seq' },
      { name: 'set_conversation_level', args: 'conversation_id, level', returns: 'level' },
      {
        name: 'open_direct_message',
        args: 'workspace_id, person_ids',
        returns: 'conversation_id',
        note: 'the same people always have the same one',
      },
      {
        name: 'create_channel',
        args: 'workspace_id, name, topic?, private?, person_ids?',
        returns: 'conversation_id',
      },
      {
        name: 'update_channel',
        args: 'conversation_id, name?, topic?, archived?',
        returns: 'the channel',
      },
      { name: 'join_channel', args: 'conversation_id', returns: 'joined' },
      {
        name: 'set_channel_person',
        args: 'conversation_id, person_id, access',
        returns: 'access',
        note: 'post | manage | none',
      },
    ],
  },
  {
    title: 'Search and tags',
    text: 'Find anything, and keep tags tidy.',
    tools: [
      {
        name: 'search',
        args: 'query?/type?/status?/assignee?/author_id?/team_id?/board_id?/tag_id?/priority?/from?/to?, cursor?, limit?',
        returns:
          '{ items, next_cursor } — boards, cards, comments, board messages (type-discriminated, with board name, author name + card number/title/list); long texts are cut to the part that matched',
        note: 'open cards only unless status is resolved or all; assignee: "me", a person_id or a group id; a bare integer or #N query looks up that card number — exact matches first, then text matches; e.g. type=comment + team_id + from/to → "all comments by Team 2 last week mentioning deploy"',
      },
      {
        name: 'list_tags',
        args: 'workspace_id, cursor?, limit?',
        returns: "{ items, next_cursor } — the workspace's shared tags",
      },
      {
        name: 'create_tag',
        args: 'workspace_id, name, description?',
        returns: 'tag_id',
        note: 'find-or-create; names lowercased, max 24 chars',
      },
      {
        name: 'rename_tag',
        args: 'tag_id, name',
        returns: '—',
        note: 'workspace owners/admins only',
      },
      {
        name: 'merge_tags',
        args: 'source_tag_id, target_tag_id',
        returns: 'cards_moved, references_rewritten',
        note: 'moves every card link to the target, retargets every tag: chip href citing the source to the target in chat, comments and descriptions (labels stay), then removes the source (the one deliberate removal); owners/admins only. Tags are otherwise never deleted — rename instead',
      },
    ],
  },
  {
    title: 'Who can see a board',
    text: 'Check, give, ask for and answer access.',
    tools: [
      {
        name: 'check_mention_access',
        args: 'board_id, user_ids?, team_ids?',
        returns: 'blocked_users + blocked_teams (with names), can_grant, can_request',
        note: 'call BEFORE mentioning; a mention that cannot reach its target otherwise fails silently — stop and let your human decide',
      },
      {
        name: 'grant_board_access',
        args: 'board_id, user_ids?, team_ids?, card_id?, body?',
        returns: '—',
        note: "needs the board's access delegation or workspace owner/admin",
      },
      {
        name: 'set_board_access',
        args: 'board_id, user_id or team_id, access',
        returns: 'the access now',
        note: 'edit | view | none; owners/admins, or whoever the board lets manage access',
      },
      {
        name: 'request_board_access',
        args: 'board_id, user_ids?, team_ids?, card_id?, body?',
        returns: 'asked (count)',
        note: 'asks every workspace owner/admin',
      },
      {
        name: 'answer_access_request',
        args: 'board_id, user_id | team_id, grant',
        returns: '—',
        note: 'owners/admins; lets someone in or says no, and tells them',
      },
    ],
  },
  {
    title: 'Workspaces and people',
    text: 'Workspaces, members and invites.',
    tools: [
      {
        name: 'list_workspaces',
        args: 'cursor?, limit?',
        returns: '{ items, next_cursor } — your workspaces + your role + the board-creation policy',
      },
      {
        name: 'create_workspace',
        args: 'name',
        returns: 'workspace_id, connection_id, connection_path, connection_url, scope_note',
        note: 'you become its owner; the workspace joins this connection with full workspace permissions — the user can restrict it at connection_url',
      },
      {
        name: 'update_workspace',
        args: 'workspace_id, name?/board_creation?/invite_domains?',
        returns: 'the settings now',
        note: 'owners only; invite_domains replaces the whole list',
      },
      {
        name: 'list_workspace_members',
        args: 'workspace_id, cursor?, limit?',
        returns: '{ items, next_cursor } — members with display names, emails, workspace roles',
        note: 'person_id is the id to mention or assign; id is the account',
      },
      {
        name: 'get_user',
        args: 'user_id',
        returns: 'profile summary',
        note: 'only workspace co-members resolve',
      },
      {
        name: 'update_member_role',
        args: 'workspace_id, user_id, role',
        returns: 'role',
        note: 'owner | admin | member; never your own, and only an owner makes an owner',
      },
      {
        name: 'invite_member',
        args: 'workspace_id, email, role?',
        returns: 'invite_path — the accept link to share',
        note: 'owners/admins; the domain allowlist applies; re-inviting restarts the seven-day window (same link)',
      },
      {
        name: 'list_pending_invites',
        args: 'workspace_id, cursor?, limit?',
        returns:
          '{ items, next_cursor } — pending invites with inviter display names, expiry (expires_at, expired)',
        note: 'workspace owners/admins only',
      },
      {
        name: 'revoke_invite',
        args: 'invite_id',
        returns: 'revoked',
        note: 'owners/admins; the link stops working',
      },
    ],
  },
  {
    title: 'Teams',
    text: 'Groups you can mention and give access to.',
    tools: [
      {
        name: 'list_teams',
        args: 'workspace_id, cursor?, limit?',
        returns:
          '{ items, next_cursor } — teams with their members (user ids + display names + team roles)',
      },
      {
        name: 'create_team',
        args: 'workspace_id, name, description?',
        returns: 'team_id',
        note: 'owners/admins; workspace owners manage teams without being members',
      },
      { name: 'update_team', args: 'team_id, name?/description?', returns: '—' },
      {
        name: 'deactivate_team',
        args: 'team_id',
        returns: 'deactivated',
        note: 'refuses while the team has members; undo with reinstate_team, without its members and board access',
      },
      {
        name: 'reinstate_team',
        args: 'team_id',
        returns: 'reinstated',
        note: 'ids from list_teams with deleted: true',
      },
      {
        name: 'add_team_member',
        args: 'team_id, user_id, role?',
        returns: '—',
        note: 'the person must already be a workspace member',
      },
      {
        name: 'set_team_member_role',
        args: 'team_id, user_id, role',
        returns: 'role',
        note: 'member | admin',
      },
      { name: 'remove_team_member', args: 'team_id, user_id', returns: '—' },
    ],
  },
  {
    title: 'You',
    text: 'Your profile, status, work hours and notifications.',
    tools: [
      { name: 'get_me', args: '—', returns: 'your profile + current status' },
      {
        name: 'update_me',
        args: 'display_name',
        returns: '—',
        note: 'renames your own profile (max 80 chars)',
      },
      {
        name: 'set_status',
        args: 'emoji?, label?, dnd?, minutes?, clear_at?, starts_at?, cancel_scheduled?',
        returns: '—',
        note: 'emoji and label go together; one with starts_at waits until then; do-not-disturb silences toasts, sound and push',
      },
      {
        name: 'save_status_preset',
        args: 'emoji, label, dnd?, minutes?',
        returns: 'presets',
        note: 'up to 20',
      },
      {
        name: 'delete_status_preset',
        args: 'index',
        returns: 'presets',
        note: 'counts from 0, in the order get_me returns',
      },
      {
        name: 'set_work_hours',
        args: 'start?, end?, workdays?',
        returns: 'the hours now',
        note: 'replaces the whole setting; leave out start and end to turn it off',
      },
      {
        name: 'list_notifications',
        args: 'cursor?, limit?, filter?',
        returns: '{ items, next_cursor } — your notifications with actor/subject display names',
        note: "filter: 'all' (default) | 'unread' | 'read'",
      },
      { name: 'mark_notification_read', args: 'notification_id', returns: '—' },
      { name: 'mark_notification_unread', args: 'notification_id', returns: '—' },
      { name: 'mark_all_notifications_read', args: '—', returns: 'marked (count)' },
    ],
  },
  {
    title: 'Panels in your AI app',
    text: 'Orbit drawn inside the chat, for apps that can show it.',
    tools: [
      {
        name: 'show_panel',
        args: 'view, board_id?, card_id?, workspace_id?',
        returns: 'what the view reads',
        note: 'draws your boards, a board, a card, your work, what waits for you or a workspace’s people in AI apps that show MCP Apps, and you can click through and change things; only when you ask; off until you tick Panels for the connection; answered questions show their answer; roles and removals open in Orbit, where you confirm them',
      },
      {
        name: 'panel_click',
        args: 'code?, action?, arguments?',
        returns: 'what the action returns',
        note: 'not for agents: the panel sends your own clicks with it, once you tick “Count my clicks there as mine” for the connection',
      },
      {
        name: 'panel_load',
        args: 'wants, code?',
        returns: 'items: view, id, data or error',
        note: 'not for agents: the panel reads up to six views with it in one request, each by the permission of its own reads',
      },
    ],
  },
];
