import { config } from './config';
import { setupDatabase } from './db/database';
import { all, run } from './db/query';
import { stripHtml } from './scraper/html';
import { createProfileService, ProfileRecord } from './services/profileService';
import { MatchReasons, matchJob } from './services/searchMatch';

const apply = process.argv.includes('--apply');

function needsCleaning(value: string): boolean {
  if (/&(?:#x?[0-9a-f]+|[a-z]+);/i.test(value)) return true;
  return /<\/?[a-z][^>]*>/i.test(value);
}

interface ScoredRow {
  id: number;
  user_id: number | null;
  status: string | null;
  source: string | null;
  title: string;
  description: string | null;
  location: string | null;
  posted_at: string | null;
  match_score: number | null;
  match_reasons: string | null;
}

function canonical(reasons: MatchReasons | null): string | null {
  if (!reasons?.titleTerm) return null;
  return JSON.stringify({
    titleTerm: reasons.titleTerm,
    skills: reasons.skills,
    location: reasons.location,
  });
}

function sameReasons(stored: string | null, next: string | null): boolean {
  if (!stored?.trim()) return next == null;
  if (!next) return false;
  try {
    const parsed = JSON.parse(stored) as Partial<MatchReasons>;
    const normalized = JSON.stringify({
      titleTerm: typeof parsed.titleTerm === 'string' ? parsed.titleTerm : null,
      skills: Array.isArray(parsed.skills) ? parsed.skills.filter((item) => typeof item === 'string') : [],
      location: typeof parsed.location === 'string' ? parsed.location : null,
    });
    return normalized === next;
  } catch {
    return false;
  }
}

async function main(): Promise<void> {
  console.log(`${apply ? 'Applying changes' : 'Dry run'} on ${config.dbPath}`);
  const db = setupDatabase(config.dbPath);
  const profiles = createProfileService(db);
  const cache = new Map<number, ProfileRecord>();
  const rows = await all<ScoredRow>(
    db,
    `SELECT id, user_id, status, source, title, description, location, posted_at, match_score, match_reasons
     FROM jobs`
  );

  let updates = 0;
  for (const row of rows) {
    const original = row.description ?? '';
    const description = needsCleaning(original) ? stripHtml(original) : original;
    const descriptionChanged = description !== original;

    // Descriptions are cleaned on every row; scores only where search set them and the user has not triaged.
    const source = row.source?.trim().toLowerCase() || 'manual';
    if (row.user_id == null || row.status !== 'new' || source === 'manual') {
      if (!descriptionChanged) continue;
      updates += 1;
      console.log(`#${row.id} ${row.title} — description cleaned`);
      if (apply) await run(db, `UPDATE jobs SET description = ? WHERE id = ?`, [description, row.id]);
      continue;
    }

    let profile = cache.get(row.user_id);
    if (!profile) {
      profile = await profiles.getProfile(row.user_id);
      cache.set(row.user_id, profile);
    }

    const result = matchJob(
      {
        title: row.title,
        url: '',
        description,
        location: row.location ?? undefined,
        postedAt: row.posted_at ?? undefined,
      },
      {
        titleTerms: profile.titleTerms,
        skills: profile.skills,
        excludeTerms: profile.excludeTerms,
        locations: profile.locations,
        remoteFrom: profile.remoteFrom,
      }
    );
    const nextReasons = canonical(result.include ? result.reasons : null);
    const nextScore = result.include ? result.score : 0;
    const scoreChanged = (row.match_score ?? 0) !== nextScore;
    const reasonsChanged = !sameReasons(row.match_reasons, nextReasons);
    if (!descriptionChanged && !scoreChanged && !reasonsChanged) continue;

    updates += 1;
    const notes = [`#${row.id} ${row.title}`];
    if (scoreChanged) notes.push(`score ${row.match_score ?? 0} → ${nextScore}`);
    if (descriptionChanged) notes.push('description cleaned');
    if (reasonsChanged) notes.push(result.include ? `matched ${result.reasons.titleTerm}` : 'no title match');
    console.log(notes.join(' — '));

    if (apply) {
      await run(
        db,
        `UPDATE jobs
         SET description = ?, match_score = ?, match_reasons = ?
         WHERE id = ? AND status = 'new'`,
        [description, nextScore, nextReasons, row.id]
      );
    }
  }

  if (updates === 0) {
    console.log('Nothing to change.');
  } else if (apply) {
    console.log(`Updated ${updates} rows.`);
  } else {
    console.log(`Would update ${updates} rows. Re-run with --apply to write.`);
  }

  db.close();
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
