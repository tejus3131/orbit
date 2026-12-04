// Unit tests for scripts/check-migrations.mjs (card #158) — the
// destructive-change lint pr-intel's migration guard runs on ADDED
// migrations. The grammar cases are dominated by the repo's real
// migration shapes: plpgsql bodies in dollar quotes, `if exists`
// variants, `on delete cascade`, and string literals that merely
// mention destructive words.
import { describe, expect, it } from 'vitest';
import {
  checkSql,
  destructiveStatements,
  hasExpandContractMarker,
  scanSql,
} from './check-migrations.mjs';

// Every destructive kind, in the shapes real migrations write them.
const DESTRUCTIVE = [
  ['drop table if exists public.board_invites;', 'DROP TABLE'], // 0004 shape
  ['alter table public.cards drop column if exists assignee_id;', 'DROP COLUMN'], // 0018 shape
  ['alter table public.cards drop title;', 'bare'],
  ['alter table public.cards rename column title to name;', 'RENAME COLUMN'],
  ['alter table public.boards rename to boardz;', 'rename'],
  ['alter table public.cards rename title to name;', 'rename'],
  [
    'alter table public.cards alter column title type text using title::text;',
    'ALTER COLUMN … TYPE',
  ],
  ['alter table public.cards alter column title set data type text;', 'TYPE'],
  ['truncate table public.events;', 'TRUNCATE'],
  ['truncate public.events;', 'TRUNCATE'],
];

// Statements that must NOT trip the lint: re-creatable, data-free drops
// and renames, cascade clauses, and destructive words that are not
// statements (comments, strings, identifiers, plpgsql branches).
const BENIGN = [
  'drop function public.mcp_exec();',
  'drop function public.truncate(text);', // name collision with TRUNCATE
  'drop policy board_select on public.boards;',
  'drop trigger card_counter on public.cards;',
  'drop index card_tags_tag_idx;',
  'drop view public.board_summary;',
  'alter table public.cards drop constraint cards_pkey;',
  'alter table public.cards alter column title drop not null;',
  'alter table public.cards alter column title drop default;',
  'alter table public.cards rename constraint cards_pkey to cards_pk;',
  'alter index card_tags_tag_idx rename to card_tags_tag_ix;',
  'alter table public.cards alter column "type" drop not null;', // column named "type"
  'create table public.t (title text references public.cards(id) on delete cascade);',
  "insert into public.notes (body) values ('drop table public.cards someday');",
  "select case when op = 'rename_board' then 'rename column a to b' end;",
  '-- drop table public.x once the RFC lands\ncreate table public.x (id uuid);',
  '/* alter table public.cards rename to boardz later */',
];

describe('checkSql', () => {
  it('flags every destructive kind', () => {
    for (const [sql, kind] of DESTRUCTIVE) {
      const { hits, allowed } = checkSql(sql);
      expect(allowed, sql).toBe(false);
      expect(hits.length, sql).toBeGreaterThan(0);
      expect(hits.map((h) => h.kind).join(' '), sql).toContain(kind);
    }
  });

  it('passes the re-creatable, data-free and non-statement shapes', () => {
    for (const sql of BENIGN) {
      const { hits, allowed } = checkSql(sql);
      expect(hits, sql).toEqual([]);
      expect(allowed, sql).toBe(true);
    }
  });

  it('checks statements inside dollar-quoted function bodies', () => {
    // plpgsql bodies execute with the migration: a real DROP TABLE in
    // one is a destructive statement of the migration.
    const body = `create function public.purge() returns void as $$
begin
  drop table public.board_invites;
end;
$$ language plpgsql;`;
    const { hits, allowed } = checkSql(body);
    expect(allowed).toBe(false);
    expect(hits.map((h) => h.kind)).toContain('DROP TABLE');
    // A destructive word inside a string literal is not a statement.
    expect(checkSql("begin execute format('drop table %I', t); end;").hits).toEqual([]);
  });

  it('reports the line the statement sits on', () => {
    const sql =
      '-- 0123: some cleanup.\ncreate table public.x (id uuid);\n\nalter table public.x drop column id;\n';
    const hits = destructiveStatements(sql);
    expect(hits).toEqual([{ kind: 'DROP COLUMN', line: 4 }]);
  });
});

describe('hasExpandContractMarker', () => {
  const MARKED = [
    '-- expand-contract: backfilled into card_assignees first, dropping the single column now.',
    '--expand-contract: contract half, expand shipped in 0210.',
    '/* expand-contract: table renamed; 0211 is the expand half. */',
    'drop table public.board_invites; -- expand-contract: yes, on purpose (see 0182)',
  ];

  it('accepts the documented marker forms, reason required', () => {
    for (const sql of MARKED) {
      expect(hasExpandContractMarker(sql), sql).toBe(true);
      expect(checkSql(sql).allowed, sql).toBe(true);
    }
    // A marker with no reason explains nothing.
    expect(hasExpandContractMarker('drop table x;\n-- expand-contract:')).toBe(false);
    expect(hasExpandContractMarker('drop table x;\n-- expand-contract:   \n')).toBe(false);
  });

  it('ignores markers inside strings — only comments can explain', () => {
    expect(hasExpandContractMarker("select '-- expand-contract: fake';")).toBe(false);
    expect(checkSql('drop table x;\n').allowed).toBe(false);
  });

  it('one marker covers every destructive statement in the file', () => {
    const sql = [
      '-- expand-contract: contract half of 0212 (expand shipped there).',
      'alter table public.cards rename to cardz;',
      'truncate public.events;',
    ].join('\n');
    const { hits, allowed } = checkSql(sql);
    expect(hits.length).toBe(2);
    expect(allowed).toBe(true);
  });
});

describe('scanSql', () => {
  it('blanks comments and strings but preserves offsets and lines', () => {
    const sql = "create policy p on public.t -- don't\nusing ('drop table x' = removed_at);";
    const { code, comments } = scanSql(sql);
    expect(code.length).toBe(sql.length);
    expect(code.split('\n').length).toBe(sql.split('\n').length);
    expect(code).not.toContain('drop table');
    // Apostrophes inside comments never open a string: the comment is
    // consumed before the scanner reaches the quote.
    expect(code).not.toContain("don't");
    expect(code).toContain('using (');
    expect(code).toContain(' = removed_at);');
    expect(comments.join('\n')).toContain("don't");
  });

  it('handles nested block comments and escaped quotes', () => {
    const sql = "/* outer /* nested */ still comment */ select 'it''s fine' as x;";
    const { code } = scanSql(sql);
    expect(code).not.toContain('nested');
    expect(code).not.toContain('it');
    expect(code).toContain('select');
    expect(code).toContain('as x;');
  });
});

it('ignores the truncate privilege, the trigger event and publication membership', () => {
  for (const sql of [
    'revoke truncate on public.cards from anon;',
    'revoke insert, truncate, references on table public.cards from anon;',
    'create trigger t before truncate on public.cards execute function f();',
    'alter publication supabase_realtime drop table public.cards;',
  ]) {
    expect(destructiveStatements(sql)).toEqual([]);
  }
  expect(destructiveStatements('truncate public.a, public.b;')).toHaveLength(1);
});
