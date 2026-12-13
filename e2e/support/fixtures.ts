// Rows a journey owns outright. A journey that must change a person's
// role or membership makes its own person: changing a seeded one is
// visible to every later journey (and a promotion deletes their board
// grants for good — the row-7 false red).
import { randomUUID } from 'node:crypto';

import { stackSql } from './stack';

export type TempMember = { id: string; name: string; remove: () => void };

/** A new workspace member who never signs in. Call `remove` in a `finally`. */
export function createTempMember(workspaceId: string): TempMember {
  const id = randomUUID();
  const name = `Temp ${id.slice(0, 8)}`;
  // GoTrue scans the token columns as strings: NULL breaks its lookups
  // (supabase/seed.sql does the same).
  stackSql(
    `insert into auth.users (id, instance_id, aud, role, email, encrypted_password,
       email_confirmed_at, created_at, updated_at, raw_app_meta_data, raw_user_meta_data,
       confirmation_token, recovery_token, email_change, email_change_token_new)
     values ('${id}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
       '${id}@example.test', '', now(), now(), now(), '{"provider":"email","providers":["email"]}',
       '{"name":"${name}"}', '', '', '', '')`,
    `select public.join_workspace('${workspaceId}', '${id}', 'member')`,
  );
  return {
    id,
    name,
    remove: () =>
      stackSql(
        `select public.end_membership(m.workspace_id, m.user_id)
           from public.workspace_members m where m.user_id = '${id}'`,
        `delete from auth.users where id = '${id}'`,
      ),
  };
}
