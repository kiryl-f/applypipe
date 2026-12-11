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
  /** Full remote region list for matching; location may show a shortened form. */
  remoteRegions?: string[];
}

export interface ScrapeOptions {
  signal?: AbortSignal;
  limit?: number;
  /** For partial runs the summary should mention, e.g. a source that rate-limited mid-run. */
  onNote?: (message: string) => void;
}

export interface JobScraper {
  readonly name: string;
  readonly company: string;
  scrape(options?: ScrapeOptions): Promise<ScrapedJob[]>;
}
