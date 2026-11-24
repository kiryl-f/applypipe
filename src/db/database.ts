import sqlite3 from 'sqlite3';
import { logger } from '../utils/logger';

function ignoreDuplicateColumn(statement: string) {
  return (err: Error | null) => {
    if (!err) return;
    if (/duplicate column/i.test(err.message)) return;
    logger.error(`Migration failed: ${statement}`, { error: err.message });
  };
}

function migrate(db: sqlite3.Database): void {
  const statements = [
    `ALTER TABLE jobs ADD COLUMN user_id INTEGER`,
    `ALTER TABLE jobs ADD COLUMN location TEXT`,
    `ALTER TABLE jobs ADD COLUMN source TEXT`,
    `ALTER TABLE jobs ADD COLUMN external_id TEXT`,
    `ALTER TABLE jobs ADD COLUMN posted_at TEXT`,
    `ALTER TABLE jobs ADD COLUMN status TEXT NOT NULL DEFAULT 'new'`,
    `ALTER TABLE job_queue ADD COLUMN user_id INTEGER`,
    `ALTER TABLE job_queue ADD COLUMN result_json TEXT`,
  ];

  for (const statement of statements) {
    db.run(statement, ignoreDuplicateColumn(statement));
  }

  db.run(`UPDATE jobs SET status = LOWER(status) WHERE status IS NOT NULL AND status != LOWER(status)`);
  db.run(`UPDATE jobs SET status = 'new' WHERE status IS NULL OR TRIM(status) = ''`);
  db.run(`UPDATE jobs SET source = 'manual' WHERE source IS NULL OR TRIM(source) = ''`);
  db.run(
    `UPDATE jobs SET user_id = (SELECT MIN(id) FROM users)
     WHERE user_id IS NULL AND (SELECT COUNT(*) FROM users) = 1`
  );
  db.run(`CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON jobs(user_id, status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_boards_user ON boards(user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_queue_user_status ON job_queue(user_id, status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_resume_chunks_user ON resume_chunks(user_id)`);
}

export function setupDatabase(dbPath: string): sqlite3.Database {
  const db = new sqlite3.Database(dbPath, (err) => {
    if (err) {
      logger.error('Failed to connect to SQLite database', { error: err.message });
      throw err;
    }
    logger.info(`Connected to SQLite database at ${dbPath}`);
  });

  db.serialize(() => {
    db.run('PRAGMA journal_mode = WAL;');
    db.run('PRAGMA foreign_keys = ON;');

    db.run(`
      CREATE TABLE IF NOT EXISTS jobs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        title TEXT NOT NULL,
        company TEXT,
        url TEXT UNIQUE NOT NULL,
        description TEXT,
        cover_letter TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER,
        location TEXT,
        source TEXT,
        external_id TEXT,
        posted_at TEXT,
        status TEXT NOT NULL DEFAULT 'new'
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS job_queue (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        job_data TEXT NOT NULL,
        status TEXT DEFAULT 'PENDING',
        attempts INTEGER DEFAULT 0,
        locked_until DATETIME DEFAULT NULL,
        error_message TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        user_id INTEGER,
        result_json TEXT
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS sessions (
        token_hash TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        expires_at TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    db.run(`
      CREATE INDEX IF NOT EXISTS idx_sessions_expires_at ON sessions(expires_at)
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS profiles (
        user_id INTEGER PRIMARY KEY,
        resume TEXT NOT NULL DEFAULT '',
        keywords TEXT NOT NULL DEFAULT '[]',
        locations TEXT NOT NULL DEFAULT '[]',
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS boards (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        source TEXT NOT NULL,
        company_name TEXT NOT NULL,
        board_token TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        UNIQUE (user_id, source, board_token),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      )
    `);

    // profiles.user_id is the profile primary key, so profile_id stores that same id.
    db.run(`
      CREATE TABLE IF NOT EXISTS resume_chunks (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id INTEGER NOT NULL,
        profile_id INTEGER NOT NULL,
        kind TEXT NOT NULL,
        body TEXT NOT NULL,
        embedding BLOB NOT NULL,
        dim INTEGER NOT NULL,
        model TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
        FOREIGN KEY (profile_id) REFERENCES profiles(user_id) ON DELETE CASCADE
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS job_vectors (
        job_id INTEGER PRIMARY KEY,
        embedding BLOB NOT NULL,
        dim INTEGER NOT NULL,
        model TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      )
    `);

    db.run(`
      CREATE TABLE IF NOT EXISTS letter_vectors (
        job_id INTEGER PRIMARY KEY,
        embedding BLOB NOT NULL,
        dim INTEGER NOT NULL,
        model TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (datetime('now')),
        FOREIGN KEY (job_id) REFERENCES jobs(id) ON DELETE CASCADE
      )
    `);

    migrate(db);
  });

  return db;
}
