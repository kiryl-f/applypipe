export class EmbeddingAccountError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('OpenRouter account error');
    this.name = 'EmbeddingAccountError';
    this.status = status;
  }
}

export class EmbeddingRateLimitError extends Error {
  constructor() {
    super('OpenRouter rate limit');
    this.name = 'EmbeddingRateLimitError';
  }
}
