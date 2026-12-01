import assert from 'node:assert/strict';
import test from 'node:test';
import { AxiosInstance } from 'axios';
import { createGoogleJobsScraper } from './googleJobsScraper';

/**
 * Cut down from Serper's Google Jobs response (`jobs`: title, companyName,
 * location, via, description, relatedLinks, postedAt, extensions).
 * `via` may be the board name or Serper's "via Board" label.
 */
const fixture = {
  jobs: [
    {
      title: 'SEO / MARKETING PROJECT MANAGER',
      companyName: 'Coalition Technologies',
      location: 'Anywhere',
      via: 'Indeed',
      description:
        'Coalition Technologies is devoted to delivering clients the highest quality work while providing our team a fun, thriving, and innovative environment.',
      extensions: ['6 days ago', 'Full-time'],
      relatedLinks: [
        {
          text: 'Indeed',
          link: 'https://www.indeed.com/viewjob?jk=8da37b6b944ed7c9&utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic',
        },
        {
          text: 'Teal',
          link: 'https://www.tealhq.com/job/seo-marketing-project-manager_1fd318fe-84dc-4fab-8718-4804cac34189',
        },
      ],
    },
    {
      title: 'Barista',
      companyName: 'Caffe Vita',
      location: 'New York, NY',
      via: 'via ZipRecruiter',
      description:
        'Caffe Vita baristas are passionate about coffee and committed to preparing top-quality coffee drinks.',
      extensions: ['25 days ago', 'Full-time'],
      relatedLinks: [
        {
          text: 'ZipRecruiter',
          link: 'https://www.ziprecruiter.com/c/Caffe-Vita/Job/Barista/-in-New-York,NY?jid=56ca50d47b5e5dae&utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic',
        },
      ],
    },
    {
      title: 'Barista - Full Time',
      companyName: 'Blue Bottle Coffee',
      location: 'New York, NY',
      via: 'Lever',
      description: '<p>At Blue Bottle, our mission is to connect the world to delicious coffee.</p>',
      relatedLinks: [
        {
          text: 'Lever',
          link: 'https://jobs.lever.co/bluebottlecoffee/bc7e35ed-e80a-4868-a953-67d627de3deb?utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic',
        },
      ],
    },
    {
      title: 'barista - Store# 71323, N LAMAR BLVD & AIRPORT BLVD',
      companyName: 'Starbucks',
      location: 'Austin, TX',
      via: 'via LinkedIn',
      description: '<p>Crafting the world’s finest coffee, one meaningful moment at a time.</p>',
      shareLink: 'https://www.google.com/search?ibp=htl;jobs&q=Barista',
      postedAt: '2024-11-02',
      extensions: ['Full-time'],
      relatedLinks: [
        {
          text: 'LinkedIn',
          link: 'https://www.linkedin.com/jobs/view/barista-store-71323?utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic',
        },
        {
          text: 'Indeed',
          link: 'https://www.indeed.com/viewjob?jk=c86d0171&utm_campaign=google_jobs_apply&utm_source=google_jobs_apply',
        },
      ],
    },
    {
      title: 'Night Barista',
      companyName: 'Caffe Vita',
      via: 'Indeed',
      shareLink: 'https://www.google.com/search?ibp=htl;jobs&q=Night+Barista',
    },
    {
      companyName: 'Caffe Vita',
      via: 'LinkedIn',
      relatedLinks: [{ text: 'LinkedIn', link: 'https://www.linkedin.com/jobs/view/missing-title' }],
    },
  ],
};

interface RecordedCall {
  url: string;
  data: Record<string, string>;
  headers: Record<string, string>;
}

function clientFor(data: unknown, calls: RecordedCall[]): AxiosInstance {
  return {
    post: async (url: string, body?: Record<string, string>, config?: { headers?: Record<string, string> }) => {
      calls.push({ url, data: body ?? {}, headers: config?.headers ?? {} });
      return { status: 200, data };
    },
  } as unknown as AxiosInstance;
}

test('google jobs maps via, the first related link, and a real posted date', async () => {
  const calls: RecordedCall[] = [];
  const scraper = createGoogleJobsScraper({
    apiKey: 'test-key',
    country: 'us',
    titleTerms: ['Barista', 'SEO manager'],
    locations: ['remote', 'Austin, TX'],
    client: clientFor(fixture, calls),
  });

  const jobs = await scraper.scrape();

  assert.equal(scraper.name, 'google_jobs');
  assert.equal(scraper.company, 'Google Jobs');
  assert.equal(jobs.length, 4);

  const indeed = jobs[0];
  assert.equal(indeed.title, 'SEO / MARKETING PROJECT MANAGER');
  assert.equal(indeed.company, 'Coalition Technologies');
  assert.equal(indeed.location, 'Anywhere');
  assert.equal(indeed.source, 'indeed');
  assert.equal(
    indeed.url,
    'https://www.indeed.com/viewjob?jk=8da37b6b944ed7c9&utm_campaign=google_jobs_apply&utm_source=google_jobs_apply&utm_medium=organic'
  );
  assert.equal(indeed.postedAt, undefined);
  assert.match(indeed.description ?? '', /Coalition Technologies is devoted/);

  const zip = jobs[1];
  assert.equal(zip.company, 'Caffe Vita');
  assert.equal(zip.location, 'New York, NY');
  assert.equal(zip.source, 'ziprecruiter');
  assert.match(zip.url, /^https:\/\/www\.ziprecruiter\.com\/c\/Caffe-Vita\//);
  assert.equal(zip.postedAt, undefined);

  const lever = jobs[2];
  assert.equal(lever.title, 'Barista - Full Time');
  assert.equal(lever.company, 'Blue Bottle Coffee');
  assert.equal(lever.source, 'lever');
  assert.match(lever.url, /^https:\/\/jobs\.lever\.co\/bluebottlecoffee\//);
  assert.equal((lever.description ?? '').includes('<'), false);
  assert.match(lever.description ?? '', /delicious coffee/);

  const linkedin = jobs[3];
  assert.equal(linkedin.title, 'barista - Store# 71323, N LAMAR BLVD & AIRPORT BLVD');
  assert.equal(linkedin.company, 'Starbucks');
  assert.equal(linkedin.location, 'Austin, TX');
  assert.equal(linkedin.source, 'linkedin');
  assert.match(linkedin.url, /^https:\/\/www\.linkedin\.com\/jobs\/view\//);
  assert.equal(linkedin.postedAt, '2024-11-02');
  assert.equal((linkedin.description ?? '').includes('<'), false);
  assert.match(linkedin.description ?? '', /finest coffee/);
  assert.notEqual(linkedin.url, fixture.jobs[3].shareLink);

  assert.equal(calls.length, 2);
  assert.equal(calls[0].url, 'https://google.serper.dev/jobs');
  assert.equal(calls[0].data.q, 'Barista');
  assert.equal(calls[0].data.gl, 'us');
  assert.equal(calls[0].data.location, 'Austin, TX');
  assert.equal(calls[0].headers['X-API-KEY'], 'test-key');
  assert.equal(calls[1].data.q, 'SEO manager');
});

test('google jobs skips the client when the key is missing', async () => {
  let calls = 0;
  const scraper = createGoogleJobsScraper({
    apiKey: '   ',
    titleTerms: ['Barista'],
    locations: ['Austin, TX'],
    client: {
      post: async () => {
        calls += 1;
        throw new Error('client should not be called');
      },
    } as unknown as AxiosInstance,
  });

  const jobs = await scraper.scrape();
  assert.deepEqual(jobs, []);
  assert.equal(calls, 0);
});

test('google jobs searches the first four titles and omits a remote-only origin', async () => {
  const calls: RecordedCall[] = [];
  const scraper = createGoogleJobsScraper({
    apiKey: 'test-key',
    country: 'UK',
    titleTerms: ['One', 'Two', 'Three', 'Four', 'Five'],
    locations: ['remote', '  Remote  '],
    client: clientFor({ jobs: [] }, calls),
  });

  await scraper.scrape();

  assert.deepEqual(
    calls.map((call) => call.data.q),
    ['One', 'Two', 'Three', 'Four']
  );
  assert.equal(calls[0].data.gl, 'uk');
  assert.equal(calls[0].data.location, undefined);
});

test('google jobs reports a Serper message when the response fails', async () => {
  const scraper = createGoogleJobsScraper({
    apiKey: 'test-key',
    titleTerms: ['Barista'],
    locations: [],
    client: {
      post: async () => ({ status: 403, data: { message: 'Not enough credits' } }),
    } as unknown as AxiosInstance,
  });

  await assert.rejects(scraper.scrape(), /Google Jobs search failed: Not enough credits/);
});

test('google jobs fails the source when every request fails, and redacts the key', async () => {
  const scraper = createGoogleJobsScraper({
    apiKey: 'secret-key',
    titleTerms: ['Barista'],
    locations: [],
    client: {
      post: async () => {
        throw new Error('connect failed api_key=secret-key X-API-KEY: secret-key');
      },
    } as unknown as AxiosInstance,
  });

  await assert.rejects(
    scraper.scrape(),
    /Google Jobs search failed: connect failed api_key=redacted X-API-KEY: redacted/
  );
});
