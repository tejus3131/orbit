#!/usr/bin/env node
// The L5 import gate (card #136, docs/architecture/layers/l5-views.md
// "May not: fetch"): no src/components file imports a SERVER FUNCTION.
//
// A server function here is Solid 2.0's mechanism: a function whose body
// carries the 'use server' directive — the compiler turns calling it into
// an RPC. A component that imports one fetches for itself, which is the
// bug class L5 exists to end: the read bypasses the store (L2), the write
// bypasses the ops registries (L3, performance-rules 8).
//
// What is NOT a violation — and why this is not oxlint's
// no-restricted-imports: oxlint matches the import SPECIFIER string, so a
// module-name ban would also outlaw (a) type-only imports (oxlint has no
// import-kind awareness — `import type { CardView } from '~/lib/boards'`
// matches the same pattern) and (b) the client helpers that share mixed
// modules with server functions (`applyTheme`, `chatSeq`,
// `getMe` — client wrappers whose 'use server' cousins live beside them).
// Both are legal: a type import is erased before any server graph exists,
// and a client wrapper keeps its server call inside L2/L3 where it
// belongs. So this check resolves each imported binding to its real
// declaration and fails only when that declaration's body (or the body of
// the callable it wraps, `GET(async () => { 'use server' … })`) carries
// the directive.
//
// The ALLOW list is the ratchet (the check-file-sizes convention): the
// component files that still imported server functions when the check
// landed (5 Dec — 44 files, 113 symbols; the card's checklist splits
// the fix one component area per PR). The list only ever shrinks:
//   - a listed file imports a NEW server symbol → fail;
//   - a listed file imports none anymore → fail with "shrink the list";
//   - an unlisted file imports one → fail.
// Tests (`*.test.*`) are out of scope: they import server modules in
// order to vi.mock them (CardDrawer.test.tsx is the shape).
//
// Usage: node scripts/check-server-imports.mjs (part of `pnpm lint`).

import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'src');
const SCOPE = path.join('src', 'components');

/** file → the server symbols it imported when the check landed. Each
 *  entry dies in the PR that fixes its file; a growing entry is a new
 *  violation (the error names the symbol it gained).
 *
 *  The card-#136 backlog, one component area per PR (the per-area
 *  split the card's checklist calls for — 44 files, 113 symbols, is
 *  several PRs past the ~400-line single-PR ceiling):
 *   - app shell / notifications / profile / access (this batch);
 *   - board drawer + chat (comments, timeline, messages, mention-access);
 *   - board route controllers (create-board-*, create-workspace-sync);
 *   - dashboard + workspace surfaces;
 *   - members + teams + connection + tags.
 *  A fix is NOT an allow-list edit alone: the fetch moves behind the
 *  store/L3 per L5, the entry dies, and the count in the header
 *  comment drops with it. */
const ALLOW = {
  'src/components/AccessRequestActions.tsx': ['acceptInvite', 'resolveAccessRequest'],
  'src/components/authorize/createAuthorizeSession.ts': ['mcpAuthSignedIn'],
  'src/components/board/settings/BoardAccess.tsx': ['setBoardTeamAccess'],
  'src/components/board/CardDrawer.tsx': ['markCardNotificationsSeen'],
  'src/components/board/ChatPrefMenu.tsx': ['getChatPref', 'setChatPref'],
  'src/components/board/TagInput.tsx': ['findOrCreateTag'],
  'src/components/board/card-drawer/comments.ts': [
    'deleteComment',
    'editComment',
    'getCardComments',
  ],
  'src/components/board/card-drawer/mention-access.ts': [
    'checkMentionAccess',
    'checkTeamMentionAccess',
    'grantMentionAccess',
    'grantTeamMentionAccess',
    'requestMentionAccess',
    'requestTeamMentionAccess',
  ],
  'src/components/board/card-drawer/timeline.ts': ['getCardEvents'],
  'src/components/board/chat/mention-access.ts': [
    'checkMentionAccess',
    'checkTeamMentionAccess',
    'grantMentionAccess',
    'grantTeamMentionAccess',
    'requestMentionAccess',
    'requestTeamMentionAccess',
  ],
  // One chat, two places to read and write: each source names its calls.
  'src/components/board/chat/source.ts': [
    'deleteBoardMessage',
    'editBoardMessage',
    'getBoardChatPage',
    'getBoardChatSnapshot',
    'postBoardMessage',
  ],
  'src/components/conversations/source.ts': [
    'deleteBoardMessage',
    'editMessage',
    'readMessages',
    'readTheseMessages',
    'sendMessage',
  ],
  // What needs an answer (a new id, a refusal) before the dialog closes.
  'src/components/conversations/Dialogs.tsx': [
    'changeChannel',
    'createChannel',
    'openDirect',
    'readChannelPeople',
    'setChannelPerson',
  ],
  'src/components/conversations/actions.ts': [
    'changeChannel',
    'joinChannel',
    'leaveChannel',
    'setConversationLevel',
  ],
  'src/components/conversations/workspace-words.ts': ['getCrossBoardCards'],
  'src/components/profile/PersonActions.tsx': ['openDirect'],
  'src/components/board/route/create-board-actions.ts': ['retireBoard', 'setBoardAccess'],
  'src/components/board/route/create-board-ops.ts': [
    'createCard',
    'createList',
    'deleteList',
    'moveCard',
    'resolveCard',
    'unresolveCard',
    'updateBoard',
    'updateCard',
    'updateList',
  ],
  'src/components/board/route/create-board-sync.ts': [
    'createCard',
    'createList',
    'deleteList',
    'getBoardRevision',
    'getBoardSnapshot',
    'moveCard',
    'resolveCard',
    'unresolveCard',
    'updateBoard',
    'updateCard',
    'updateList',
  ],
  'src/components/board/route/create-board-ui.ts': [
    'getCrossBoardCards',
    'getWorkspaceBoardList',
    'markBoardNotificationsSeen',
  ],
  // Extracted from src/routes/search.tsx (card #291 — the file-size limit
  // forced the split; routes are out of this check's scope, components
  // are not). Carries the same two symbols the members/board wiring files
  // hold — no new fetch entered a component.
  'src/components/connection/connection-autosave.ts': [
    'renameConnection',
    'updateConnectionPermissions',
  ],
  'src/components/dashboard/CreateWorkspaceCard.tsx': ['createWorkspace'],
  'src/components/dashboard/dashboard-sync.ts': [
    'createBoard',
    'getBoardsSnapshot',
    'getWorkspaceSnapshot',
  ],
  'src/components/members/BoardCreationPolicy.tsx': ['updateBoardCreation'],
  'src/components/members/DangerZone.tsx': ['deleteWorkspace'],
  'src/components/members/InviteAllowlist.tsx': ['updateInviteDomains'],
  'src/components/members/InviteDialog.tsx': ['inviteMember'],
  'src/components/members/MembersList.tsx': ['removeMember', 'updateMemberRole'],
  'src/components/members/RetiredBoards.tsx': ['reviveBoard'],
  'src/components/members/LeaveWorkspace.tsx': ['leaveWorkspace'],
  'src/components/members/PendingInvites.tsx': ['inviteMember', 'revokeInvite'],
  'src/components/members/TeamsList.tsx': ['createTeam', 'deleteTeam', 'reinstateTeam'],
  'src/components/members/WorkspaceName.tsx': ['renameWorkspace'],
  'src/components/NotificationBell.tsx': [
    'getMyInboxPage',
    'markInboxSeen',
    'markNotificationSeen',
  ],
  'src/components/NotificationFeed.tsx': ['markNotificationSeen', 'resolveAccessRequest'],
  'src/components/profile/DangerZone.tsx': ['deleteAccount'],
  'src/components/profile/PictureField.tsx': ['setAvatarUrl'],
  'src/components/profile/PictureNameSection.tsx': ['updateProfile'],
  'src/components/profile/SecuritySection.tsx': ['signOutAllDevices'],
  'src/components/PushSetup.tsx': ['getVapidPublicKey', 'savePushSubscription'],
  'src/components/tags/tag-edit.ts': ['getTagCardCounts', 'mergeTags', 'updateTag'],
  'src/components/tags/tag-feed.ts': ['getTagEvents'],
  'src/components/team/TeamMembers.tsx': ['addTeamMember', 'removeTeamMember', 'setTeamMemberRole'],
  'src/components/UserMenu.tsx': ['endServerSession', 'removePushSubscription', 'signOut'],
  'src/components/WorkspaceSwitcher.tsx': ['createWorkspace'],
};

// ── module resolution ────────────────────────────────────────────────────
// Specifiers arrive as `~/lib/…` or `../lib/…`; both must land under
// src/ for a server function to be reachable through them (bare package
// specifiers cannot carry a 'use server' body here).

export function resolveSpecifier(spec, fromFile) {
  const base = spec.startsWith('~/')
    ? path.join(SRC, spec.slice(2))
    : spec.startsWith('./') || spec.startsWith('../')
      ? path.resolve(path.dirname(fromFile), spec)
      : null;
  if (!base) return null;
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.tsx'),
  ]) {
    try {
      if (readFileSync(candidate)) return candidate;
    } catch {
      // try the next candidate
    }
  }
  return null;
}

// ── export extraction (per file, cached) ────────────────────────────────
// Formatting is prettier-enforced, which the span matcher relies on:
// declarations start at column 0, bodies are brace-matched with strings
// and comments skipped (a 'use server' inside a comment must not count).

const cache = new Map();

/** Walk `text` from `start`, returning the index just past the matching
 *  close of the bracket at `start`, or -1. Strings, template literals
 *  and comments are skipped. */
function matchBracket(text, start) {
  const pairs = { '(': ')', '[': ']', '{': '}' };
  const close = pairs[text[start]];
  if (!close) return -1;
  const opens = { ...pairs, [close]: close }; // same-char close for strings is handled below
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      i++;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') i++;
        i++;
      }
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    if (pairs[c]) depth++;
    else if (c === close || (depth > 0 && Object.values(pairs).includes(c))) {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/** Everything the file exports: exported name → { file, text } (its own
 *  declaration's span) or { spec, orig } (a re-export to resolve). */
function exportsOf(file) {
  if (cache.has(file)) return cache.get(file);
  const text = readFileSync(file, 'utf8');
  const entry = { text, own: new Map(), froms: [], local: new Map(), stars: [] };
  cache.set(file, entry);

  // The file's own import bindings (for `import { x } …; export { x };`).
  for (const m of text.matchAll(/import\s+(?:type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/g)) {
    for (const raw of m[1].split(',')) {
      const bit = raw.trim();
      if (!bit) continue;
      const asMatch = bit.match(/^(\S+)\s+as\s+(\S+)$/);
      const local = asMatch ? asMatch[2] : bit.split(/\s/)[0];
      entry.local.set(local, { spec: m[2], orig: asMatch ? asMatch[1] : local });
    }
  }

  // export function NAME / export async function NAME — the span is the
  // BODY: the parameter list is matched first (object-typed parameters
  // open a `{` of their own — `function f(input: { … }) {`), then the
  // return type is walked past (its object literals close before the
  // body: `Promise<{ id: string }> {`) — a candidate followed by
  // annotation closers (`>` `]`) and another `{` is an annotation, and
  // the body is the brace that follows.
  for (const m of text.matchAll(/export\s+(?:default\s+)?(?:async\s+)?function\s*\*?\s*(\w+)/g)) {
    const paren = text.indexOf('(', m.index);
    const paramsEnd = matchBracket(text, paren);
    const from = paramsEnd > 0 ? paramsEnd : m.index;
    let brace = -1;
    let depth = 0;
    for (let i = from; i < text.length; i++) {
      const c = text[i];
      if (c === ';' && depth === 0) break; // an overload signature, no body
      if (c === '{' && depth === 0) {
        brace = i;
        break;
      }
      if ('([{<'.includes(c)) depth++;
      else if (')]}'.includes(c)) depth--;
    }
    for (let hop = 0; hop < 3 && brace >= 0; hop++) {
      const matched = matchBracket(text, brace);
      if (matched < 0) break;
      let j = matched;
      while (j < text.length && (/\s/.test(text[j]) || text[j] === '>' || text[j] === ']')) j++;
      if (text[j] === '{') brace = j;
      else break;
    }
    const end = matchBracket(text, brace);
    entry.own.set(m[1], {
      text: end > 0 ? text.slice(brace, end) : text.slice(m.index, m.index + 400),
    });
  }
  // export const/let NAME = …  (span = the full initializer, so a
  // `GET(async () => { 'use server' … })` wrapper counts; prettier's
  // semicolons terminate it)
  for (const m of text.matchAll(/export\s+(?:const|let|var)\s+(\w+)\s*=/g)) {
    const eq = text.indexOf('=', m.index);
    let end = eq + 1;
    let depth = 0;
    for (let i = eq + 1; i < text.length; i++) {
      const c = text[i];
      if (depth === 0 && c === ';') {
        end = i;
        break;
      }
      if (c === '"' || c === "'" || c === '`') {
        const quote = c;
        i++;
        while (i < text.length && text[i] !== quote) {
          if (text[i] === '\\') i++;
          i++;
        }
        continue;
      }
      if (c === '/' && text[i + 1] === '/') {
        while (i < text.length && text[i] !== '\n') i++;
        continue;
      }
      if (c === '/' && text[i + 1] === '*') {
        i += 2;
        while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
        i++;
        continue;
      }
      if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) {
        depth--;
        if (depth === 0) {
          end = i + 1;
          break;
        }
      }
    }
    entry.own.set(m[1], { text: text.slice(m.index, end) });
  }
  // export { A, B as C } [from 'spec']  (multi-line included)
  for (const m of text.matchAll(/export\s*\{([^}]*)\}(?:\s*from\s*["']([^"']+)["'])?/g)) {
    for (const raw of m[1].split(',')) {
      const bit = raw.trim();
      if (!bit) continue;
      const asMatch = bit.match(/^(\S+)\s+as\s+(\S+)$/);
      const orig = asMatch ? asMatch[1] : bit;
      const exported = asMatch ? asMatch[2] : bit;
      if (m[2]) entry.froms.push({ exported, orig, spec: m[2] });
      else entry.froms.push({ exported, orig, local: true });
    }
  }
  // export * from 'spec'
  for (const m of text.matchAll(/export\s*\*\s*from\s*["']([^"']+)["']/g)) {
    entry.stars.push(m[1]);
  }
  return entry;
}

/** Resolve one exported name through re-exports to a real declaration. */
export function findDeclaration(file, name, depth = 0) {
  if (depth > 10) return null;
  const entry = exportsOf(file);
  const own = entry.own.get(name);
  if (own) return { file, text: own.text };
  for (const re of entry.froms) {
    if (re.exported !== name) continue;
    if (re.local) {
      const imp = entry.local.get(re.orig);
      if (imp) {
        const target = resolveSpecifier(imp.spec, file);
        if (target) return findDeclaration(target, imp.orig, depth + 1);
      }
      continue;
    }
    const target = resolveSpecifier(re.spec, file);
    if (target) return findDeclaration(target, re.orig, depth + 1);
  }
  for (const spec of entry.stars) {
    const target = resolveSpecifier(spec, file);
    if (!target) continue;
    const found = findDeclaration(target, name, depth + 1);
    if (found) return found;
  }
  return null;
}

/** True when the declaration's span carries the 'use server' directive
 *  in CODE: comments are stripped first (a prose mention of the
 *  directive is not one), then the span is tested. */
export function isServerFunction(file, name) {
  const decl = findDeclaration(file, name);
  if (!decl) return false;
  return /['"]use server['"]/.test(stripComments(decl.text));
}

/** The span with // line comments and /* block comments removed. */
function stripComments(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      out += c;
      i++;
      while (i < text.length && text[i] !== quote) {
        if (text[i] === '\\') {
          out += text[i] + (text[i + 1] ?? '');
          i++;
        } else out += text[i];
        i++;
      }
      out += text[i] ?? '';
      continue;
    }
    if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && text[i + 1] === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i++;
      continue;
    }
    out += c;
  }
  return out;
}

// ── component scan ──────────────────────────────────────────────────────

function walk(dir, out = []) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.[cm]?[jt]sx?$/.test(e.name) && !/\.test\.[cm]?[jt]sx?$/.test(e.name)) out.push(p);
  }
  return out;
}

/** file → sorted list of server-function names it imports (runtime
 *  bindings only: `import type` clauses and `type X` specifiers are
 *  erased at compile time and import nothing). */
export function scanComponents(componentsDir = path.join(SRC, 'components')) {
  const found = new Map();
  for (const file of walk(componentsDir)) {
    const rel = path.relative(ROOT, file).split(path.sep).join('/');
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/import\s+(type\s+)?\{([^}]*)\}\s*from\s*["']([^"']+)["']/gs)) {
      if (m[1]) continue; // `import type { … }` — erased, imports nothing
      const target = resolveSpecifier(m[3], file);
      if (!target) continue;
      for (const raw of m[2].split(',')) {
        const bit = raw.trim();
        if (!bit) continue;
        if (/^type\s/.test(bit)) continue; // `type X` specifier — erased
        const asMatch = bit.match(/^(\S+)\s+as\s+(\S+)$/);
        const name = asMatch ? asMatch[1] : bit;
        if (!isServerFunction(target, name)) continue;
        if (!found.has(rel)) found.set(rel, new Set());
        found.get(rel).add(name);
      }
    }
  }
  return found;
}

/** Pure evaluation over a scanned map — the three ratchet modes. */
export function evaluate(found, allow = ALLOW) {
  const errors = [];
  for (const [file, symbols] of found) {
    const listed = allow[file];
    if (!listed) {
      errors.push(
        `${file}: imports server function(s) ${[...symbols]
          .sort()
          .map((s) => `'${s}'`)
          .join(
            ', ',
          )} — a component fetches (L5 "May not: fetch"). Move the call behind the store/L3 (card #136), or allow-list the file in scripts/check-server-imports.mjs with a justification.`,
      );
      continue;
    }
    const fresh = [...symbols].filter((s) => !listed.includes(s));
    if (fresh.length > 0) {
      errors.push(
        `${file}: allow-listed for ${JSON.stringify(listed)} but now also imports ${fresh.map((s) => `'${s}'`).join(', ')} — the list only shrinks.`,
      );
    }
  }
  for (const [file, listed] of Object.entries(allow)) {
    if (found.has(file)) continue;
    errors.push(
      `${file}: allow-listed for ${JSON.stringify(listed)} but imports no server function anymore — fixed! Shrink the list: remove its entry.`,
    );
  }
  return errors;
}

function main() {
  const found = scanComponents();
  const errors = evaluate(found);
  if (errors.length > 0) {
    console.error(`server-imports: ${errors.length} violation(s)`);
    for (const e of errors) console.error(`  ${e}`);
    process.exit(1);
  }
  const total = [...found.values()].reduce((n, s) => n + s.size, 0);
  console.error(
    `server-imports: no component imports a server function (${found.size} allow-listed file(s), ${total} backlog symbol(s), list only shrinks)`,
  );
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) main();
