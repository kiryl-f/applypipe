export interface ScrapedJob {
  title: string;
  company?: string;
  url: string;
  description?: string;
  location?: string;
  department?: string;
  externalId?: string;
  postedAt?: string;
  /** Set when one scraper returns roles from several sites. */
  source?: string;
}

export interface ScrapeOptions {
  signal?: AbortSignal;
  limit?: number;
}

export interface JobScraper {
  readonly name: string;
  readonly company: string;
  scrape(options?: ScrapeOptions): Promise<ScrapedJob[]>;
}
