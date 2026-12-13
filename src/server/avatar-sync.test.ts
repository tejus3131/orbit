// The profile picture's contract (migration 0086): Supabase Auth user
// metadata is the source of truth, profiles.avatar_url its trigger-kept
// mirror. Runs against the LOCAL stack and skips when it is unreachable,
// like db-guards.test.ts; every case runs in one transaction that rolls back.
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const DB_URL = 'postgresql://postgres:postgres@127.0.0.1:54322/postgres';

const psql = (script: string): string =>
  execFileSync('psql', [DB_URL, '-v', 'ON_ERROR_STOP=1', '-qAt', '-c', script], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

const canConnect = (() => {
  try {
    psql('select 1');
    return true;
  } catch {
    process.stderr.write('[avatar-sync] local stack unreachable — tests SKIP\n');
    return false;
  }
})();

const d = canConnect ? describe : describe.skip;

const ID = '5a5a5a5a-5a5a-5a5a-5a5a-5a5a5a5a5a5a';
const insertUser = (meta: object) =>
  `insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
   values ('${ID}', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'avatar-sync@example.test', '${JSON.stringify(meta)}')`;
const setMeta = (patch: object) =>
  `update auth.users set raw_user_meta_data = raw_user_meta_data || '${JSON.stringify(patch)}' where id = '${ID}'`;
const avatarOf = `select coalesce(avatar_url, '<none>') from public.accounts where id = '${ID}'`;

/** Run statements, then read the mirrored picture. The explicit `begin` is
 *  never committed: the session ends and Postgres rolls everything back. */
function run(...statements: string[]): string {
  return psql(`begin; ${statements.join('; ')}; ${avatarOf}`).trim();
}

d('profile avatar mirror (local stack)', () => {
  it('copies a provider image on sign-up (GitHub avatar_url)', () => {
    expect(run(insertUser({ avatar_url: 'https://avatars.githubusercontent.com/u/1' }))).toBe(
      'https://avatars.githubusercontent.com/u/1',
    );
  });

  it('copies an OIDC picture (Google)', () => {
    expect(run(insertUser({ picture: 'https://lh3.googleusercontent.com/a/x' }))).toBe(
      'https://lh3.googleusercontent.com/a/x',
    );
  });

  it('leaves an email-only user with no picture', () => {
    expect(run(insertUser({}))).toBe('<none>');
  });

  it('mirrors an upload, and a later OAuth refresh does not overwrite it', () => {
    expect(
      run(
        insertUser({}),
        setMeta({ custom_avatar_url: 'https://x.test/up' }),
        setMeta({ avatar_url: 'https://avatars.githubusercontent.com/u/2' }),
      ),
    ).toBe('https://x.test/up');
  });

  it('falls back to the provider image when the upload is removed', () => {
    expect(
      run(
        insertUser({ avatar_url: 'https://avatars.githubusercontent.com/u/3' }),
        setMeta({ custom_avatar_url: 'https://x.test/up' }),
        setMeta({ custom_avatar_url: null }),
      ),
    ).toBe('https://avatars.githubusercontent.com/u/3');
  });

  it('ignores non-https values', () => {
    expect(run(insertUser({ avatar_url: 'http://insecure.test/a.png' }))).toBe('<none>');
  });
});
