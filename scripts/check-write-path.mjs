#!/usr/bin/env node
// The single-write-path check (card #132, ADR-5): server fns must not
// write tables directly — every mutation goes through a per-op function
// (`supabase.rpc('mcp_*', …)`), so web and MCP cannot drift. A direct
// `.from(table).insert|update|delete|upsert(` in src/lib is a bug; the
// rare legitimate exception lands in the allow-list below WITH a
// reason, and the reason is reviewed when the list grows.
//
// Match is whitespace-insensitive (prettier breaks long chains across
// lines) but chain-strict: the write verb must be the FIRST call after
// `.from(table)` — `.from(t).select(…)` is a read and never matches,
// `.from(t).update(…)` does.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const SRC = new URL('../src/lib', import.meta.url).pathname;

// file → tables it may still write directly, each with why.
// Growing this list needs a justification in the PR — shrinking it
// needs none.
const ALLOW = {
  'settings.ts': {
    // createWorkspace: no per-op fn yet — the id must exist before the
    // owner membership row can reference it, and the MCP
    // create_workspace twin would take one transaction with a CTE, not
    // two chained calls. Card #132's scope left it in TS.
    workspaces: 'createWorkspace: two-step bootstrap (id, then owner row)',
    workspace_members: 'createWorkspace: the owner membership insert above',
  },
  'invites.ts': {
    // inviteMember: the service-client email→profile lookup happens
    // around the upsert, and the Resend email send is not expressible
    // in SQL — the invite row write stays next to it.
    workspace_invites: 'inviteMember: Resend email send rides the same fn',
  },
  'tokens.ts': {
    // Personal token management has no MCP twin (an agent cannot rename
    // or delete the very token it authenticates with).
    api_tokens: 'no MCP twin: token self-management is web-only',
  },
  'notifications.ts': {
    // seen_at is the reader's own read-state, not domain data.
    notifications: 'seen_at: read-state, not a domain write',
  },
  'theme.ts': {
    // A per-user profile preference, no workspace data, no MCP tool.
    profiles: 'theme: per-user preference, no MCP surface',
  },
  'chat-prefs.ts': {
    // Per-user UI state (collapsed panels), not domain data.
    chat_prefs: 'per-user UI state, no MCP surface',
  },
  'mcp-auth.ts': {
    // The MCP browser-auth handshake ISSUER: single-use codes the
    // edge function consumes; the op twins here are the issuer itself.
    mcp_auth_codes: 'auth handshake issuer — no op exists to call',
  },
  'push.ts': {
    // removePushSubscription (#273): the browser releases its own
    // endpoint row at sign-out — RLS delete_own already authorizes
    // exactly this, and no MCP twin exists (an agent cannot hold a
    // web-push subscription). save_push_subscription needed SECURITY
    // DEFINER for the cross-account takeover; plain removal does not.
    push_subscriptions: 'push: browser releases its own endpoint row at sign-out',
  },
};

const VERBS = ['insert', 'update', 'delete', 'upsert'];
const WRITE_RE = /\.from\((['"])([\w.]+)\1\)\.(insert|update|delete|upsert)\(/g;

const offenders = [];

function walk(dir) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      walk(full);
      continue;
    }
    if (!entry.endsWith('.ts')) continue;
    const file = entry;
    // Whitespace-stripped: prettier line breaks inside a chain become
    // one matchable sequence again.
    const flat = readFileSync(full, 'utf8').replace(/\s+/g, '');
    for (const match of flat.matchAll(WRITE_RE)) {
      const table = match[2];
      const verb = match[3];
      if (ALLOW[file]?.[table]) continue;
      offenders.push(`${file}: .from('${table}').${verb}( — not in the allow-list`);
    }
  }
}

walk(SRC);

if (offenders.length > 0) {
  console.error('Direct table writes in src/lib (ADR-5: use supabase.rpc):');
  for (const line of offenders) console.error(`  ${line}`);
  console.error('');
  console.error('Every mutation goes through a per-op function. If this write is a genuine');
  console.error(
    'exception, add it to the allow-list in scripts/check-write-path.mjs WITH a reason.',
  );
  process.exit(1);
}
console.log('write-path: no direct table writes outside the allow-list');
