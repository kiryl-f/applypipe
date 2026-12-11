import { cleanLocation, stripHtml } from '../html.js';

export interface LinkedinCard {
  externalId: string;
  title: string;
  company: string;
  location?: string;
  postedAt?: string;
  url: string;
}

const VIEW_BASE = 'https://www.linkedin.com/jobs/view';

function firstGroup(html: string, pattern: RegExp): string | undefined {
  const match = pattern.exec(html);
  if (!match?.[1]) return undefined;
  return stripHtml(match[1]).trim() || undefined;
}

export function parseLinkedinSearchHtml(html: string): LinkedinCard[] {
  const chunks = html.split(/data-entity-urn="urn:li:jobPosting:/);
  const cards: LinkedinCard[] = [];

  for (let index = 1; index < chunks.length; index += 1) {
    const segment = chunks[index];
    const idMatch = /^(\d+)"/.exec(segment);
    if (!idMatch) continue;
    const externalId = idMatch[1];
    const title = firstGroup(segment, /<h3[^>]*class="[^"]*base-search-card__title[^"]*"[^>]*>([\s\S]*?)<\/h3>/i);
    if (!title) continue;
    const company =
      firstGroup(segment, /<h4[^>]*class="[^"]*base-search-card__subtitle[^"]*"[^>]*>([\s\S]*?)<\/h4>/i) ||
      'Unknown';
    const location = cleanLocation(
      firstGroup(segment, /<span[^>]*class="[^"]*job-search-card__location[^"]*"[^>]*>([\s\S]*?)<\/span>/i)
    );
    const postedAt = /<time[^>]*datetime="([^"]+)"/i.exec(segment)?.[1];
    cards.push({
      externalId,
      title,
      company,
      location,
      postedAt,
      url: `${VIEW_BASE}/${externalId}`,
    });
  }

  return cards;
}

export function parseLinkedinJobDetailHtml(html: string): string {
  const match = /<div[^>]*class="[^"]*show-more-less-html__markup[^"]*"[^>]*>([\s\S]*?)<\/div>/i.exec(html);
  if (!match?.[1]) return '';
  return stripHtml(match[1]);
}
