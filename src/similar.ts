import { withEmbeddingService } from './embeddings/cli';

const jobId = Number(process.argv[2]);
const k = process.argv[3] === undefined ? 5 : Number(process.argv[3]);

if (!Number.isInteger(jobId) || jobId < 1 || !Number.isInteger(k) || k < 1) {
  console.error('Usage: npm run similar -- <jobId> [k]');
  process.exit(1);
}

withEmbeddingService(async (service) => {
  const result = await service.similarJobs(jobId, k);
  if (result.state === 'missing-job') {
    console.log(`No role with id ${jobId}.`);
    return;
  }
  if (result.state === 'not-embedded') {
    console.log('Embeddings for this role are missing or still being built.');
    return;
  }
  if (result.matches.length === 0) {
    console.log('No other roles are embedded yet.');
    return;
  }
  for (const match of result.matches) {
    const company = match.company ? ` — ${match.company}` : '';
    console.log(`${match.score.toFixed(3)}  ${match.id}  ${match.title}${company}`);
  }
})
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
