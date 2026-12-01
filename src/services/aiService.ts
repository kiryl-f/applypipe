import axios, { AxiosInstance } from 'axios';
import { Config } from '../config';
import { FIT_SYSTEM_PROMPT, fitUserContent } from './fitPrompt';
import { FitAssessment, FitJobInput, parseFitReply, trimFitText } from './fitReply';
import { parseSuggestionReply, ProfileSuggestions, SUGGEST_SYSTEM_PROMPT, suggestUserContent } from './suggestPrompt';

export const OPENROUTER_TIMEOUT_MS = 60_000;

const ACCOUNT_STATUSES = new Set([401, 402, 403, 429]);

export class OpenRouterAccountError extends Error {
  readonly status: number;

  constructor(status: number) {
    super('OpenRouter account error');
    this.name = 'OpenRouterAccountError';
    this.status = status;
  }
}

export function isOpenRouterAccountError(err: unknown): err is OpenRouterAccountError {
  return err instanceof OpenRouterAccountError;
}

export interface AIService {
  generateCoverLetter(resume: string, jobDescription: string): Promise<string>;
  checkFit(resume: string, job: FitJobInput): Promise<FitAssessment>;
  suggestFromResume(resume: string): Promise<ProfileSuggestions>;
}

export function createAIService(config: Config, client: AxiosInstance = axios): AIService {
  async function complete(model: string, messages: Array<{ role: string; content: string }>, temperature: number): Promise<string> {
    const response = await client.post(
      config.openRouter.endpoint,
      { model, messages, temperature },
      {
        timeout: OPENROUTER_TIMEOUT_MS,
        headers: {
          Authorization: `Bearer ${config.openRouter.apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://github.com/applypipe',
          'X-Title': 'ApplyPipe',
        },
        validateStatus: () => true,
      }
    );

    const status = typeof response.status === 'number' ? response.status : 200;
    if (ACCOUNT_STATUSES.has(status)) {
      throw new OpenRouterAccountError(status);
    }
    if (status >= 400) {
      throw new Error('OpenRouter API Error: request failed');
    }

    const data = response.data as { choices?: Array<{ message?: { content?: unknown } }> };
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || !content.trim()) {
      throw new Error('OpenRouter API Error: empty response');
    }
    return content;
  }

  return {
    generateCoverLetter: async (resume: string, jobDescription: string): Promise<string> => {
      return complete(
        config.openRouter.model,
        [
          {
            role: 'system',
            content:
              "You are a professional career coach and copywriter. Write a concise, compelling, and natural-sounding cover letter matching the candidate's resume to the job description provided. Use plain text only, with no markdown, headings, or bullet syntax.",
          },
          {
            role: 'user',
            content: `Candidate Resume:\n${resume}\n\nJob Description:\n${jobDescription}\n\nWrite a short cover letter for this position.`,
          },
        ],
        0.7
      );
    },

    checkFit: async (resume: string, job: FitJobInput): Promise<FitAssessment> => {
      const content = await complete(
        config.openRouter.fitModel,
        [
          { role: 'system', content: FIT_SYSTEM_PROMPT },
          {
            role: 'user',
            content: fitUserContent(trimFitText(resume), {
              title: job.title,
              company: job.company,
              location: job.location,
              description: trimFitText(job.description),
            }),
          },
        ],
        0
      );
      return parseFitReply(content);
    },

    suggestFromResume: async (resume: string): Promise<ProfileSuggestions> => {
      const content = await complete(
        config.openRouter.fitModel,
        [
          { role: 'system', content: SUGGEST_SYSTEM_PROMPT },
          { role: 'user', content: suggestUserContent(trimFitText(resume)) },
        ],
        0
      );
      return parseSuggestionReply(content);
    },
  };
}
