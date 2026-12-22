import { describe, expect, it } from 'vitest';
import { SiweAuth, type Queryable } from '../src/auth';
import { hashPassword } from '../src/password';

type Row = Record<string, unknown>;

function memoryDb(): Queryable & { users: Row[] } {
  const users: Row[] = [];
  const tokens: Row[] = [];
  return {
    users,
    query: async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => {
      const q = sql.replace(/\s+/g, ' ');
      if (q.includes('INSERT INTO auth.users (email, password_hash')) {
        const email = String(params[0]);
        if (users.some((u) => String(u.email).toLowerCase() === email)) {
          const err = Object.assign(new Error('duplicate'), { code: '23505' });
          throw err;
        }
        const row = {
          id: `u-${users.length + 1}`,
          wallet_address: null,
          email,
          password_hash: params[1],
          created_at: new Date().toISOString(),
          last_sign_in_at: new Date().toISOString(),
          raw_user_meta_data: {},
        };
        users.push(row);
        return { rows: [row] as T[], rowCount: 1 };
      }
      if (q.includes('FROM auth.users WHERE lower(email)')) {
        const email = String(params[0]);
        const row = users.find((u) => String(u.email).toLowerCase() === email && u.password_hash);
        return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
      }
      if (q.includes('UPDATE auth.users SET last_sign_in_at')) {
        return { rows: [] as T[], rowCount: 1 };
      }
      if (q.includes('INSERT INTO auth.refresh_tokens')) {
        tokens.push({ token_hash: params[0], user_id: params[1], session_id: params[2] });
        return { rows: [] as T[], rowCount: 1 };
      }
      if (q.includes('FROM auth.users WHERE id')) {
        const row = users.find((u) => u.id === params[0]);
        return { rows: (row ? [row] : []) as T[], rowCount: row ? 1 : 0 };
      }
      return { rows: [] as T[], rowCount: 0 };
    },
  };
}

const deps = (db: ReturnType<typeof memoryDb>) => ({
  db,
  jwtSecret: 'x'.repeat(40),
  accessTtlSec: 60,
  refreshTtlSec: 60,
  siweDomains: [] as string[],
  erc1271: async () => false,
});

describe('email/password auth', () => {
  it('signs up, stores only a hash, and signs in with a GoTrue-shaped session', async () => {
    const db = memoryDb();
    const auth = new SiweAuth(deps(db));
    const session = await auth.signUp('Ryan@Example.COM', 'secret1');
    expect(session.user.email).toBe('ryan@example.com');
    expect(session.user.app_metadata.provider).toBe('email');
    expect(session.access_token.split('.')).toHaveLength(3);
    expect(String(db.users[0].password_hash).startsWith('scrypt$')).toBe(true);
    expect(JSON.stringify(db.users[0])).not.toContain('secret1');

    const again = await auth.signInWithPassword('ryan@example.com', 'secret1');
    expect(again.user.id).toBe(session.user.id);
    await expect(auth.signInWithPassword('ryan@example.com', 'wrong!!')).rejects.toMatchObject({
      status: 400,
      code: 'invalid_credentials',
    });
    await expect(auth.signUp('ryan@example.com', 'secret1')).rejects.toMatchObject({
      status: 422,
      code: 'user_already_exists',
    });
  });

  it('rejects short passwords and unknown emails without leaking which failed', async () => {
    const db = memoryDb();
    const auth = new SiweAuth(deps(db));
    await expect(auth.signUp('a@b.co', '123')).rejects.toMatchObject({ status: 400 });
    db.users.push({
      id: 'u-x',
      wallet_address: null,
      email: 'known@example.com',
      password_hash: await hashPassword('secret1'),
      created_at: new Date().toISOString(),
      last_sign_in_at: null,
      raw_user_meta_data: {},
    });
    await expect(auth.signInWithPassword('missing@example.com', 'secret1')).rejects.toMatchObject({
      code: 'invalid_credentials',
    });
  });
});
