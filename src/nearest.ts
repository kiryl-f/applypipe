import { withEmbeddingService } from './embeddings/cli';

const userId = Number(process.argv[2]);
const text = process.argv[3];
const k = process.argv[4] === undefined ? 5 : Number(process.argv[4]);

if (!Number.isInteger(userId) || userId < 1 || !text || !Number.isInteger(k) || k < 1) {
  console.error('Usage: npm run nearest -- <userId> "text" [k]');
  process.exit(1);
}

function preview(heading: string | null, body: string): string {
  const prefix = heading ? `${heading} — ` : '';
  const textBody = prefix && body.startsWith(prefix) ? body.slice(prefix.length) : body;
  return textBody.slice(0, 80);
}

withEmbeddingService(async (service) => {
  const result = await service.nearestChunks(userId, text, k);
  if (result.state === 'off') {
    console.log('Embeddings are off. Set EMBED_PROVIDER to local, or openrouter with OPENROUTER_API_KEY.');
    return;
  }
  if (result.state === 'not-embedded') {
    console.log('Resume embeddings are missing or still being built.');
    return;
  }
  for (const match of result.matches) {
    console.log(`${match.score.toFixed(3)}  ${match.heading ?? '—'}  ${preview(match.heading, match.text)}`);
  }
})
  .then(() => process.exit(0))
  .catch((err: unknown) => {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  });
