import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import type { AxiosInstance } from 'axios';
import { matchJob, titleMatches } from '../../services/searchMatch';
import { parseLinkedinJobDetailHtml, parseLinkedinSearchHtml } from './linkedinHtml';
import { createLinkedinScraper, LinkedinScraperOptions, planLinkedinSearches } from './linkedinScraper';

const searchPage = readFileSync(path.join(__dirname, 'fixtures/linkedin-search.html'), 'utf8');
const detailPage = readFileSync(path.join(__dirname, 'fixtures/linkedin-detail.html'), 'utf8');

type Reply = { status: number; data: string };
interface Call {
  url: string;
  params: Record<string, string>;
}

function scraperWith(options: Partial<LinkedinScraperOptions>, reply: (call: Call, index: number) => Reply) {
  const calls: Call[] = [];
  const client = {
    get: async (url: string, config?: { params?: Record<string, string> }) => {
      const call = { url, params: config?.params ?? {} };
      calls.push(call);
      return reply(call, calls.length - 1);
    },
  } as unknown as AxiosInstance;
  const scraper = createLinkedinScraper({
    titleTerms: ['full stack'],
    locations: ['Remote'],
    delayMs: 0,
    retryDelayMs: 0,
    client,
    ...options,
  });
  return { scraper, calls };
}

const officeDetail = '<div class="show-more-less-html__markup">Join our team in the Paris office.</div>';

function realPages(call: Call): Reply {
  if (!call.url.includes('jobPosting')) return { status: 200, data: searchPage };
  return { status: 200, data: call.url.endsWith('/4474373332') ? detailPage : officeDetail };
}

test('parses real LinkedIn search cards and descriptions', () => {
  const cards = parseLinkedinSearchHtml(searchPage);
  assert.deepEqual(
    cards.map((card) => [card.externalId, card.title, card.company, card.location]),
    [
      ['4474373332', 'Full-Stack Engineer', 'ElevenLabs', 'Dublin, County Dublin, Ireland'],
      ['4498552937', 'Full Stack Developer | Java, JavaScript & Data (100% Remoto)', 'Infortec Consultores', 'Madrid, Community of Madrid, Spain'],
      ['4492045778', 'Développeur FullStack Java Angular H/F', 'Inetum', 'Saint-Ouen-l’Aumône, Île-de-France, France'],
    ]
  );
  assert.equal(cards[0]?.url, 'https://www.linkedin.com/jobs/view/4474373332');
  const description = parseLinkedinJobDetailHtml(detailPage);
  assert.match(description, /remote and can be executed globally/);
  assert.equal(description.includes('<'), false);
});

test('remote searches run per Remote-from region, or worldwide for Anywhere', () => {
  assert.deepEqual(planLinkedinSearches(['Full Stack'], ['Remote', 'Berlin'], ['Poland', 'European Union']), [
    { keywords: 'Full Stack remote', location: 'Poland', remote: true },
    { keywords: 'Full Stack remote', location: 'European Union', remote: true },
    { keywords: 'Full Stack', location: 'Berlin', remote: false },
  ]);
  for (const anywhere of [[], ['Anywhere'], ['Poland', 'anywhere']]) {
    assert.deepEqual(planLinkedinSearches(['Full Stack'], ['remote'], anywhere), [
      { keywords: 'Full Stack remote', location: 'Worldwide', remote: true },
    ]);
  }
});

test('only roles whose wording says remote are labelled remote', async () => {
  const { scraper } = scraperWith({ remoteFrom: ['Anywhere'] }, realPages);
  const jobs = await scraper.scrape();

  assert.deepEqual(
    jobs.map((job) => job.location),
    ['Remote · Dublin, County Dublin, Ireland', 'Remote · Madrid, Community of Madrid, Spain', 'Saint-Ouen-l’Aumône, Île-de-France, France']
  );
  const criteria = { titleTerms: ['full stack', 'fullstack', 'full-stack'], skills: [], excludeTerms: [], locations: ['remote'] };
  assert.deepEqual(
    jobs.map((job) => matchJob(job, criteria).include),
    [true, true, false]
  );
});

test('descriptions are fetched only for wanted roles, up to the limit', async () => {
  const { scraper, calls } = scraperWith(
    { detailLimit: 1, wantsDescription: (job) => titleMatches(job.title, ['full stack', 'fullstack']) },
    realPages
  );
  const notes: string[] = [];
  const jobs = await scraper.scrape({ onNote: (note) => notes.push(note) });

  assert.equal(calls.filter((call) => call.url.includes('jobPosting')).length, 1);
  assert.equal(jobs.filter((job) => job.description).length, 1);
  assert.deepEqual(notes, ['LinkedIn: loaded descriptions for 1 of 3 matching roles.']);
});

test('a 429 or 999 is retried and the run carries on', async () => {
  const { scraper, calls } = scraperWith({ wantsDescription: () => false }, (call, index) =>
    index < 2 ? { status: index === 0 ? 429 : 999, data: '' } : realPages(call)
  );
  const notes: string[] = [];
  const jobs = await scraper.scrape({ onNote: (note) => notes.push(note) });

  assert.equal(calls.length, 3);
  assert.equal(jobs.length, 3);
  assert.deepEqual(notes, []);
});

test('two requests failing every retry stop LinkedIn with a note, keeping earlier roles', async () => {
  const { scraper, calls } = scraperWith(
    { titleTerms: ['full stack', 'react', 'node'], maxAttempts: 2, wantsDescription: () => false },
    (call, index) => (index === 0 ? realPages(call) : { status: 429, data: '' })
  );
  const notes: string[] = [];
  const jobs = await scraper.scrape({ onNote: (note) => notes.push(note) });

  assert.equal(jobs.length, 3);
  assert.equal(calls.length, 5);
  assert.deepEqual(notes, ['LinkedIn rate-limited this search; kept 3 roles found before it stopped.']);
});

test('throws when LinkedIn never answers', async () => {
  const { scraper } = scraperWith({ maxAttempts: 2 }, () => ({ status: 999, data: '' }));
  await assert.rejects(scraper.scrape(), /LinkedIn search failed: status 999/);
});

test('other errors are not retried', async () => {
  const { scraper, calls } = scraperWith({}, () => ({ status: 404, data: '' }));
  await assert.rejects(scraper.scrape(), /status 404/);
  assert.equal(calls.length, 1);
});

test('limit and URL dedupe work across searches', async () => {
  const { scraper } = scraperWith({ titleTerms: ['full stack', 'java'], wantsDescription: () => false }, realPages);
  const all = await scraper.scrape();
  assert.equal(all.length, 3);
  const { scraper: limited } = scraperWith({ wantsDescription: () => false }, realPages);
  assert.equal((await limited.scrape({ limit: 2 })).length, 2);
});

test('roles whose title does not settle remote get descriptions first', async () => {
  const { scraper, calls } = scraperWith({ detailLimit: 2 }, realPages);
  await scraper.scrape();
  const described = calls.filter((call) => call.url.includes('jobPosting')).map((call) => call.url.split('/').pop());
  assert.deepEqual(described, ['4474373332', '4492045778']);
});

test('each search gets a turn at the description budget', async () => {
  const otherPage = searchPage.replace(/44\d{8}/g, (id) => `9${id.slice(1)}`);
  const { scraper, calls } = scraperWith({ titleTerms: ['full stack', 'java'], detailLimit: 2 }, (call) =>
    call.url.includes('jobPosting') || call.params.keywords?.startsWith('full stack') ? realPages(call) : { status: 200, data: otherPage }
  );
  await scraper.scrape();
  const described = calls.filter((call) => call.url.includes('jobPosting')).map((call) => call.url.split('/').pop());
  assert.deepEqual(described, ['4474373332', '9474373332']);
});

test('descriptions from earlier runs are reused instead of fetched again', async () => {
  const known = new Map([['4474373332', 'This role is remote and can be executed globally.']]);
  const first = scraperWith({ knownDescriptions: known }, realPages);
  const jobs = await first.scraper.scrape();

  const fetched = first.calls.filter((call) => call.url.includes('jobPosting')).map((call) => call.url.split('/').pop());
  assert.deepEqual(fetched, ['4492045778', '4498552937']);
  assert.equal(jobs[0]?.location, 'Remote · Dublin, County Dublin, Ireland');
  assert.deepEqual([...known.keys()].sort(), ['4474373332', '4492045778', '4498552937']);

  const second = scraperWith({ knownDescriptions: known }, realPages);
  await second.scraper.scrape();
  assert.equal(second.calls.filter((call) => call.url.includes('jobPosting')).length, 0);
});
