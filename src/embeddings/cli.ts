import { config } from '../config';
import { setupDatabase } from '../db/database';
import { createEmbeddingService, EmbeddingService } from '../services/embeddingService';
import { createEmbeddingProvider } from './provider';

export async function withEmbeddingService(fn: (service: EmbeddingService) => Promise<void>): Promise<void> {
  const db = setupDatabase(config.dbPath);
  try {
    const provider = createEmbeddingProvider(config);
    const service = createEmbeddingService(db, provider, {
      model: config.embed.model,
      dailyCap: config.embed.dailyCap,
    });
    await fn(service);
  } finally {
    db.close();
  }
}
