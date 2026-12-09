import { createHash } from 'node:crypto';

export function contentHash(model: string, text: string): string {
  return createHash('sha256').update(model).update('\n').update(text).digest('hex');
}
