import crypto from 'node:crypto';
import argon2 from 'argon2';
import type { Database } from 'sqlite3';

export interface AuthUser {
  id: number;
  username: string;
  createdAt: string;
}

export interface SessionRecord {
  userId: number;
  username: string;
  expiresAt: string;
}

export interface AuthServiceOptions {
  sessionTtlMs?: number;
}

const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

const ARGON2_OPTIONS: argon2.HashOptions = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function runQuery(db: Database, sql: string, params: unknown[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    db.run(sql, params, (err) => {
      if (err) reject(err);
      else resolve();
    });
  });
}

function getRow<T>(db: Database, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    db.get<T>(sql, params, (err, row) => {
      if (err) reject(err);
      else resolve(row);
    });
  });
}

export function createAuthService(db: Database, options: AuthServiceOptions = {}) {
  const sessionTtlMs = options.sessionTtlMs ?? DEFAULT_SESSION_TTL_MS;

  async function createUser(username: string, password: string): Promise<AuthUser> {
    const normalizedUsername = username.trim().toLowerCase();
    const passwordHash = await argon2.hash(password, ARGON2_OPTIONS);

    await runQuery(
      db,
      `INSERT INTO users (username, password_hash) VALUES (?, ?)`,
      [normalizedUsername, passwordHash]
    );

    const row = await getRow<{ id: number; username: string; created_at: string }>(
      db,
      `SELECT id, username, created_at FROM users WHERE username = ?`,
      [normalizedUsername]
    );

    if (!row) {
      throw new Error('Failed to load newly created user');
    }

    return {
      id: row.id,
      username: row.username,
      createdAt: row.created_at,
    };
  }

  async function verifyCredentials(username: string, password: string): Promise<AuthUser | null> {
    const normalizedUsername = username.trim().toLowerCase();
    const row = await getRow<{ id: number; username: string; password_hash: string; created_at: string }>(
      db,
      `SELECT id, username, password_hash, created_at FROM users WHERE username = ?`,
      [normalizedUsername]
    );

    if (!row) return null;

    const isValid = await argon2.verify(row.password_hash, password);
    if (!isValid) return null;

    return {
      id: row.id,
      username: row.username,
      createdAt: row.created_at,
    };
  }

  async function createSession(userId: number): Promise<{ token: string; expiresAt: string }> {
    const token = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashToken(token);
    const expiresAt = new Date(Date.now() + sessionTtlMs).toISOString();

    await runQuery(
      db,
      `INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`,
      [tokenHash, userId, expiresAt]
    );

    return { token, expiresAt };
  }

  async function validateSession(rawToken: string | undefined): Promise<SessionRecord | null> {
    if (!rawToken) return null;

    const tokenHash = hashToken(rawToken);
    const nowIso = new Date().toISOString();

    const row = await getRow<{ user_id: number; username: string; expires_at: string }>(
      db,
      `SELECT s.user_id, u.username, s.expires_at
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ? AND s.expires_at > ?`,
      [tokenHash, nowIso]
    );

    if (!row) return null;

    return {
      userId: row.user_id,
      username: row.username,
      expiresAt: row.expires_at,
    };
  }

  async function revokeSession(rawToken: string | undefined): Promise<void> {
    if (!rawToken) return;
    const tokenHash = hashToken(rawToken);
    await runQuery(db, `DELETE FROM sessions WHERE token_hash = ?`, [tokenHash]);
  }

  async function cleanupExpiredSessions(): Promise<void> {
    const nowIso = new Date().toISOString();
    await runQuery(db, `DELETE FROM sessions WHERE expires_at <= ?`, [nowIso]);
  }

  async function countUsers(): Promise<number> {
    const row = await getRow<{ count: number }>(db, `SELECT COUNT(*) AS count FROM users`);
    return row?.count ?? 0;
  }

  async function createFirstUser(username: string, password: string): Promise<AuthUser | null> {
    await runQuery(db, 'BEGIN IMMEDIATE');
    try {
      const row = await getRow<{ count: number }>(db, `SELECT COUNT(*) AS count FROM users`);
      if ((row?.count ?? 0) > 0) {
        await runQuery(db, 'ROLLBACK');
        return null;
      }
      const user = await createUser(username, password);
      await runQuery(db, 'COMMIT');
      return user;
    } catch (err) {
      await runQuery(db, 'ROLLBACK').catch(() => undefined);
      throw err;
    }
  }

  return {
    createUser,
    createFirstUser,
    countUsers,
    verifyCredentials,
    createSession,
    validateSession,
    revokeSession,
    cleanupExpiredSessions,
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
