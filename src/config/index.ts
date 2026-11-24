import dotenv from 'dotenv';
dotenv.config();

export interface Config {
  port: number;
  dbPath: string;
  secretToken: string;
  openRouter: {
    apiKey: string;
    model: string;
    endpoint: string;
  };
  adzuna: {
    appId: string;
    appKey: string;
    country: string;
  };
  gemini: {
    apiKey: string;
    model: string;
    dimensions: number;
    baseUrl: string;
  };
  mcp: {
    port: number;
    token: string;
    userId: number | null;
  };
  corsOrigin: string;
  sessionTtlMs: number;
}

function embedDimensions(): number {
  const parsed = Number(process.env.GEMINI_EMBED_DIM);
  if (!Number.isInteger(parsed) || parsed < 128 || parsed > 3072) return 768;
  return parsed;
}

function optionalUserId(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export const config: Config = {
  port: Number(process.env.PORT) || 3000,
  dbPath: process.env.DB_PATH || './jobs.db',
  secretToken: process.env.PI_SECRET_TOKEN || '',
  openRouter: {
    apiKey: process.env.OPENROUTER_API_KEY || '',
    model: process.env.OPENROUTER_MODEL || 'baidu/ernie-5.5-flash-preview',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  },
  adzuna: {
    appId: process.env.ADZUNA_APP_ID || '',
    appKey: process.env.ADZUNA_APP_KEY || '',
    country: process.env.ADZUNA_COUNTRY || 'us',
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
    dimensions: embedDimensions(),
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  mcp: {
    port: Number(process.env.MCP_PORT) || 3001,
    token: process.env.MCP_TOKEN || process.env.PI_SECRET_TOKEN || '',
    userId: optionalUserId(process.env.MCP_USER_ID),
  },
  corsOrigin: 'http://localhost:5173',
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000
};
