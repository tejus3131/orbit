// The parts of supabase/seed.sql that every journey relies on: who is in
// which seeded workspace and team, who can open which seeded board, and
// the names journeys select by. Timestamps are left out on purpose, so a
// row that was removed and put back reads as unchanged.
import { stackQuery } from './stack';

const SEEDED = `'5eed0000-%'`;

const STATE_SQL = `
select concat_ws(' ', 'workspace_member', workspace_id, user_id, role)
  from public.workspace_members where workspace_id::text like ${SEEDED}
union all
select concat_ws(' ', 'team_member', team_id, user_id, role)
  from public.team_members where team_id::text like ${SEEDED}
union all
select concat_ws(' ', 'board_access', board_id, user_id, access)
  from public.board_person_grants where board_id::text like ${SEEDED}
union all
select concat_ws(' ', 'board_team_access', board_id, team_id, access)
  from public.board_team_grants where board_id::text like ${SEEDED}
union all
select concat_ws(' ', 'board', id, name, created_by, retired_at is not null)
  from public.boards where id::text like ${SEEDED}
union all
select concat_ws(' ', 'workspace', id, name) from public.workspaces where id::text like ${SEEDED}
union all
select concat_ws(' ', 'team', id, name) from public.teams where id::text like ${SEEDED}
union all
select concat_ws(' ', 'tag', id, name) from public.tags where id::text like ${SEEDED}
union all
select concat_ws(' ', 'profile', id, display_name) from public.profiles where id::text like ${SEEDED}
order by 1`;

export const readSeedState = (): string[] => stackQuery(STATE_SQL);

export function changedSeedRows(before: string[], after: string[]): string[] {
  const was = new Set(before);
  const is = new Set(after);
  return [
    ...before.filter((row) => !is.has(row)).map((row) => `- ${row}`),
    ...after.filter((row) => !was.has(row)).map((row) => `+ ${row}`),
  ];
}
