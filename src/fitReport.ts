import sqlite3 from 'sqlite3';
import { config } from './config';
import { all } from './db/query';

const STATUSES = ['new', 'saved', 'applied', 'passed'] as const;
const LEVELS = ['1', '2', '3', '4', '5', 'unchecked'] as const;

interface ReportRow {
  user_id: number | null;
  username: string | null;
  status: string | null;
  fit_level: number | null;
  count: number;
}

function cell(value: string | number, width: number): string {
  return String(value).padEnd(width);
}

function openReadOnly(dbPath: string): Promise<sqlite3.Database> {
  return new Promise((resolve, reject) => {
    const db = new sqlite3.Database(dbPath, sqlite3.OPEN_READONLY, (err) => {
      if (err) reject(err);
      else resolve(db);
    });
  });
}

function levelKey(value: number | null): (typeof LEVELS)[number] {
  if (value === 1 || value === 2 || value === 3 || value === 4 || value === 5) return String(value) as (typeof LEVELS)[number];
  return 'unchecked';
}

async function main(): Promise<void> {
  const db = await openReadOnly(config.dbPath);
  let rows: ReportRow[];
  try {
    rows = await all<ReportRow>(
      db,
      `SELECT j.user_id AS user_id,
              u.username AS username,
              j.status AS status,
              j.fit_level AS fit_level,
              COUNT(*) AS count
       FROM jobs j
       LEFT JOIN users u ON u.id = j.user_id
       GROUP BY j.user_id, u.username, j.status, j.fit_level
       ORDER BY j.user_id, j.status, j.fit_level`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`Could not read fit results: ${message}`);
    db.close();
    process.exitCode = 1;
    return;
  }

  if (rows.length === 0) {
    console.log('No roles.');
    db.close();
    return;
  }

  const users = new Map<string, { label: string; counts: Map<string, number> }>();
  for (const row of rows) {
    const key = String(row.user_id ?? 'none');
    let user = users.get(key);
    if (!user) {
      const name = row.username?.trim() || 'unknown';
      user = { label: `User ${row.user_id ?? 'none'} (${name})`, counts: new Map() };
      users.set(key, user);
    }
    const status = row.status ?? 'new';
    const bucket = `${status}:${levelKey(row.fit_level)}`;
    user.counts.set(bucket, (user.counts.get(bucket) ?? 0) + row.count);
  }

  for (const user of users.values()) {
    console.log(user.label);
    console.log([cell('status', 10), ...LEVELS.map((level) => cell(level, 12))].join(''));
    for (const status of STATUSES) {
      const counts = LEVELS.map((level) => cell(user.counts.get(`${status}:${level}`) ?? 0, 12));
      console.log([cell(status, 10), ...counts].join(''));
    }
    console.log('');
  }

  db.close();
}

void main();
