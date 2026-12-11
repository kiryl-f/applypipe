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
    `ALTER TABLE jobs ADD COLUMN match_score INTEGER NOT NULL DEFAULT 0`,
    `ALTER TABLE jobs ADD COLUMN notes TEXT NOT NULL DEFAULT ''`,
    `ALTER TABLE jobs ADD COLUMN applied_at TEXT`,
    `ALTER TABLE job_queue ADD COLUMN user_id INTEGER`,
    `ALTER TABLE job_queue ADD COLUMN result_json TEXT`,
    `ALTER TABLE profiles ADD COLUMN search_cadence TEXT NOT NULL DEFAULT 'off'`,
    `ALTER TABLE profiles ADD COLUMN skills TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE profiles ADD COLUMN exclude_terms TEXT NOT NULL DEFAULT '[]'`,
    `ALTER TABLE jobs ADD COLUMN match_reasons TEXT`,
    `ALTER TABLE jobs ADD COLUMN fit_verdict TEXT`,
    `ALTER TABLE jobs ADD COLUMN fit_json TEXT`,
    `ALTER TABLE jobs ADD COLUMN fit_input_hash TEXT`,
    `ALTER TABLE jobs ADD COLUMN fit_checked_at TEXT`,
    `ALTER TABLE jobs ADD COLUMN fit_error TEXT`,
    `ALTER TABLE profiles ADD COLUMN suggested_json TEXT`,
    `ALTER TABLE jobs ADD COLUMN fit_level INTEGER`,
    `ALTER TABLE profiles ADD COLUMN google_jobs_at TEXT`,
    `ALTER TABLE profiles ADD COLUMN remotive_enabled INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE profiles ADD COLUMN remoteok_enabled INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE profiles ADD COLUMN himalayas_enabled INTEGER NOT NULL DEFAULT 1`,
    `ALTER TABLE profiles ADD COLUMN remote_from TEXT NOT NULL DEFAULT '[]'`,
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
  db.run(`
    CREATE TABLE IF NOT EXISTS dismissed_urls (
      user_id INTEGER NOT NULL,
      url TEXT NOT NULL,
      company TEXT,
      title TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (user_id, url),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  db.run(
    `ALTER TABLE dismissed_urls ADD COLUMN company TEXT`,
    ignoreDuplicateColumn(`ALTER TABLE dismissed_urls ADD COLUMN company TEXT`)
  );
  db.run(
    `ALTER TABLE dismissed_urls ADD COLUMN title TEXT`,
    ignoreDuplicateColumn(`ALTER TABLE dismissed_urls ADD COLUMN title TEXT`)
  );
  db.run(`
    CREATE TABLE IF NOT EXISTS source_checks (
      user_id INTEGER NOT NULL,
      source TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      PRIMARY KEY (user_id, source),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_jobs_user_status ON jobs(user_id, status)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_boards_user ON boards(user_id)`);
  db.run(`CREATE INDEX IF NOT EXISTS idx_queue_user_status ON job_queue(user_id, status)`);

  db.run(`
    CREATE TABLE IF NOT EXISTS resume_chunks (
      user_id INTEGER NOT NULL,
      idx INTEGER NOT NULL,
      heading TEXT,
      text TEXT NOT NULL,
      PRIMARY KEY (user_id, idx),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  // Chunk idx repeats per user, so user_id is part of the key.
  db.run(`
    CREATE TABLE IF NOT EXISTS embeddings (
      kind TEXT NOT NULL CHECK (kind IN ('job', 'resume')),
      ref_id INTEGER NOT NULL,
      user_id INTEGER NOT NULL,
      model TEXT NOT NULL,
      dim INTEGER NOT NULL,
      hash TEXT NOT NULL,
      vector BLOB NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      PRIMARY KEY (kind, ref_id, user_id, model),
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    )
  `);
  db.run(`CREATE INDEX IF NOT EXISTS idx_embeddings_user_kind_model ON embeddings(user_id, kind, model)`);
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
        status TEXT NOT NULL DEFAULT 'new',
        match_score INTEGER NOT NULL DEFAULT 0,
        notes TEXT NOT NULL DEFAULT '',
        applied_at TEXT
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
        search_cadence TEXT NOT NULL DEFAULT 'off',
        google_jobs_at TEXT,
        remotive_enabled INTEGER NOT NULL DEFAULT 1,
        remoteok_enabled INTEGER NOT NULL DEFAULT 1,
        himalayas_enabled INTEGER NOT NULL DEFAULT 1,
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

    migrate(db);
  });

  return db;
}
