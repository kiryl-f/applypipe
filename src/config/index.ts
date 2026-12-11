import dotenv from 'dotenv';
import { logger } from '../utils/logger';
dotenv.config();

export interface Config {
  port: number;
  dbPath: string;
  secretToken: string;
  openRouter: {
    apiKey: string;
    model: string;
    fitModel: string;
    endpoint: string;
  };
  fitDailyCap: number;
  adzuna: {
    appId: string;
    appKey: string;
    country: string;
  };
  linkedin: {
    enabled: boolean;
  };
  gemini: {
    apiKey: string;
    model: string;
    dimensions: number;
    baseUrl: string;
  };
  embed: {
    provider: EmbedProviderName;
    model: string;
    dailyCap: number;
    sweep: boolean;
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

function positiveInt(value: string | undefined, fallback: number): number {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1) return fallback;
  return parsed;
}

export type EmbedProviderName = 'openrouter' | 'local' | 'off';

function embedProviderName(): EmbedProviderName {
  const raw = (process.env.EMBED_PROVIDER || 'openrouter').trim().toLowerCase();
  if (raw === 'local' || raw === 'off' || raw === 'openrouter') return raw;
  return 'openrouter';
}

function embedModel(provider: EmbedProviderName): string {
  const configured = process.env.EMBED_MODEL?.trim();
  if (configured) return configured;
  if (provider === 'local') return 'Xenova/gte-small';
  return 'openai/text-embedding-3-small';
}

function optionalUserId(value: string | undefined): number | null {
  if (!value?.trim()) return null;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

const embedProvider = embedProviderName();

export const config: Config = {
  port: Number(process.env.PORT) || 3000,
  dbPath: process.env.DB_PATH || './jobs.db',
  secretToken: process.env.PI_SECRET_TOKEN || '',
  openRouter: {
    apiKey: process.env.OPENROUTER_API_KEY || '',
    model: process.env.OPENROUTER_MODEL || 'baidu/ernie-5.5-flash-preview',
    fitModel: process.env.OPENROUTER_FIT_MODEL || process.env.OPENROUTER_MODEL || 'baidu/ernie-5.5-flash-preview',
    endpoint: 'https://openrouter.ai/api/v1/chat/completions',
  },
  fitDailyCap: positiveInt(process.env.FIT_DAILY_CAP, 200),
  adzuna: {
    appId: process.env.ADZUNA_APP_ID || '',
    appKey: process.env.ADZUNA_APP_KEY || '',
    country: process.env.ADZUNA_COUNTRY || 'us',
  },
  linkedin: {
    enabled: (process.env.LINKEDIN_SEARCH || '').trim().toLowerCase() === 'on',
  },
  gemini: {
    apiKey: process.env.GEMINI_API_KEY || '',
    model: process.env.GEMINI_EMBED_MODEL || 'gemini-embedding-001',
    dimensions: embedDimensions(),
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
  },
  embed: {
    provider: embedProvider,
    model: embedModel(embedProvider),
    dailyCap: positiveInt(process.env.EMBED_DAILY_CAP, 1000),
    sweep: process.env.EMBEDDINGS !== 'off',
  },
  mcp: {
    port: Number(process.env.MCP_PORT) || 3001,
    token: process.env.MCP_TOKEN || process.env.PI_SECRET_TOKEN || '',
    userId: optionalUserId(process.env.MCP_USER_ID),
  },
  corsOrigin: 'http://localhost:5173',
  sessionTtlMs: 7 * 24 * 60 * 60 * 1000
};

export function warnIfUnusedSerperKey(): void {
  if (process.env.SERPER_API_KEY?.trim()) {
    logger.warn('SERPER_API_KEY is set but Serper has no jobs endpoint; Google Jobs is disabled.');
  }
}
