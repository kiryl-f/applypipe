import { config, warnIfUnusedSerperKey } from './config/index';
import { all } from './db/query';
import { setupDatabase } from './db/database';
import { createSearchService } from './services/searchService';

async function main() {
  const db = setupDatabase(config.dbPath);
  const searchService = createSearchService(db, config);

  try {
    const users = await all<{ id: number; username: string }>(
      db,
      `SELECT id, username FROM users ORDER BY id`
    );

    if (users.length === 0) {
      console.log('No users yet. Sign in requires an existing account before a search can run.');
      return;
    }

    for (const user of users) {
      console.log(`\nSearching for ${user.username}...`);
      const result = await searchService.runForUser(user.id);
      console.table(result.summaries);
      for (const note of result.notes) {
        console.log(`- ${note}`);
      }
    }
  } finally {
    db.close((err) => {
      if (err) {
        console.error('Error closing SQLite database:', err);
        process.exit(1);
      }
    });
  }
}

warnIfUnusedSerperKey();
main().catch((err) => {
  console.error('Fatal scraper error:', err);
  process.exit(1);
});
