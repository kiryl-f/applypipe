import assert from 'node:assert/strict';
import test from 'node:test';
import { ScrapedJob } from '../scraper/types';
import { MatchCriteria, matchJob } from './searchMatch';

function job(overrides: Partial<ScrapedJob> & Pick<ScrapedJob, 'title'>): ScrapedJob {
  return { url: 'https://example.com/role', ...overrides };
}

const daysAgo = (days: number): string => new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();

test('title words match by prefix, including front end and frontend', () => {
  const criteria: MatchCriteria = {
    titleTerms: ['frontend engineer'],
    skills: [],
    excludeTerms: [],
    locations: [],
  };

  assert.equal(
    matchJob(job({ title: 'Senior Front-End Software Engineer' }), criteria).include,
    true
  );
  assert.equal(matchJob(job({ title: 'Frontend Engineering Lead' }), criteria).include, true);
  assert.equal(
    matchJob(job({ title: 'Frontend Engineer, UI Platform' }), { ...criteria, titleTerms: ['frontend'] }).reasons
      .titleTerm,
    'frontend'
  );
  assert.equal(
    matchJob(job({ title: 'Software Engineer, New Grad - Frontend' }), { ...criteria, titleTerms: ['frontend'] })
      .include,
    true
  );
});

test('a title term does not match an unrelated word that merely contains those letters', () => {
  const result = matchJob(job({ title: 'Creative Engineer' }), {
    titleTerms: ['react'],
    skills: [],
    excludeTerms: [],
    locations: [],
  });
  assert.equal(result.include, false);
  assert.equal(result.score, 0);
});

test('evidence false positives are not saved for a frontend title', () => {
  const criteria: MatchCriteria = {
    titleTerms: ['frontend'],
    skills: ['typescript', 'react'],
    excludeTerms: [],
    locations: [],
  };
  for (const title of [
    'Indirect Tax Systems Specialist',
    'Strategy & Operations, Infrastructure',
    'High-School Internship',
    'Account Executive, Singapore',
  ]) {
    assert.equal(matchJob(job({ title, description: 'Remote react typescript' }), criteria).include, false, title);
  }
});

test('an exclude term drops the role by title', () => {
  const result = matchJob(job({ title: 'Frontend Engineering Intern' }), {
    titleTerms: ['frontend'],
    skills: [],
    excludeTerms: ['intern'],
    locations: [],
  });
  assert.equal(result.include, false);
  assert.equal(result.score, 0);
  assert.deepEqual(result.reject, { rule: 'excluded', detail: 'intern' });
});

test('location is read from the location field only', () => {
  const criteria: MatchCriteria = {
    titleTerms: ['frontend'],
    skills: [],
    excludeTerms: [],
    locations: ['Remote'],
  };
  const barcelona = matchJob(
    job({
      title: 'Frontend Engineer, UI Platform',
      location: 'Barcelona',
      description: 'This role is remote and mentions remote work throughout.',
    }),
    criteria
  );
  assert.equal(barcelona.include, false);

  const remote = matchJob(job({ title: 'Frontend Engineer', location: 'Remote - North America' }), criteria);
  assert.equal(remote.include, true);
  assert.equal(remote.reasons.location, 'Remote');
});

test('unknown location passes and no configured locations leaves the reason empty', () => {
  const titled = job({ title: 'Frontend Engineer', location: 'na' });
  const unknown = matchJob(titled, {
    titleTerms: ['frontend'],
    skills: [],
    excludeTerms: [],
    locations: ['Remote'],
  });
  assert.equal(unknown.include, true);
  assert.equal(unknown.reasons.location, null);

  const open = matchJob(job({ title: 'Frontend Engineer', location: 'Barcelona' }), {
    titleTerms: ['frontend'],
    skills: [],
    excludeTerms: [],
    locations: [],
  });
  assert.equal(open.include, true);
  assert.equal(open.reasons.location, null);
});

test('skills match whole words in the description and fill the score', () => {
  const recent = matchJob(
    job({
      title: 'Frontend Engineer',
      description: 'We use React and TypeScript. Experience with reactive systems is irrelevant.',
      postedAt: daysAgo(2),
    }),
    {
      titleTerms: ['frontend'],
      skills: ['react', 'typescript', 'graphql', 'java'],
      excludeTerms: [],
      locations: [],
    }
  );
  assert.deepEqual(recent.reasons.skills, ['react', 'typescript']);
  assert.equal(recent.score, 60 + 15 + 10);

  const stale = matchJob(
    job({
      title: 'Frontend Engineer',
      description: 'No listed skills here.',
      postedAt: daysAgo(20),
    }),
    { titleTerms: ['frontend'], skills: ['react'], excludeTerms: [], locations: [] }
  );
  assert.deepEqual(stale.reasons.skills, []);
  assert.equal(stale.score, 60);

  const full = matchJob(
    job({ title: 'Frontend Engineer', description: 'React', postedAt: daysAgo(1) }),
    { titleTerms: ['frontend'], skills: ['react'], excludeTerms: [], locations: [] }
  );
  assert.equal(full.score, 100);
});

test('a role with no title match is not included', () => {
  const result = matchJob(job({ title: 'Accountant', description: 'React typescript remote' }), {
    titleTerms: [],
    skills: ['react'],
    excludeTerms: [],
    locations: [],
  });
  assert.equal(result.include, false);
  assert.equal(result.score, 0);
  assert.deepEqual(result.reasons, { titleTerm: null, skills: [], location: null });
  assert.deepEqual(result.reject, { rule: 'title' });
});

test('remote also matches distributed, anywhere, work from home, wfh, and remote-first', () => {
  const criteria: MatchCriteria = {
    titleTerms: ['marketing'],
    skills: [],
    excludeTerms: [],
    locations: ['remote'],
  };
  const include = (location: string): boolean =>
    matchJob(job({ title: 'Marketing Manager', location }), criteria).include;

  assert.equal(include('Distributed'), true);
  assert.equal(include('Distributed; Hybrid'), true);
  assert.equal(include('Anywhere'), true);
  assert.equal(include('Work from home'), true);
  assert.equal(include('WFH'), true);
  assert.equal(include('Remote-first'), true);
  assert.equal(include('Hybrid'), false);
  assert.equal(include('Hybrid - San Francisco'), false);

  const hybrid = matchJob(job({ title: 'Marketing Manager', location: 'Hybrid - San Francisco' }), criteria);
  assert.deepEqual(hybrid.reject, { rule: 'location', detail: 'Hybrid - San Francisco' });
});

test('remote from filters remote-board restrictions after the location check passes', () => {
  const criteria: MatchCriteria = {
    titleTerms: ['engineer'],
    skills: [],
    excludeTerms: [],
    locations: ['remote'],
    remoteFrom: ['Europe', 'Poland', 'Worldwide'],
  };

  assert.equal(matchJob(job({ title: 'Full Stack Engineer', location: 'Remote' }), criteria).include, true);
  assert.equal(
    matchJob(
      job({ title: 'Full Stack Engineer', location: 'Remote · Poland', remoteRegions: ['Poland'] }),
      criteria
    ).include,
    true
  );
  assert.equal(
    matchJob(
      job({
        title: 'Full Stack Engineer',
        location: 'Remote · Europe, Middle East',
        remoteRegions: ['Europe', 'Middle East'],
      }),
      criteria
    ).include,
    true
  );
  const china = matchJob(
    job({ title: 'Full Stack Engineer (China)', location: 'Remote · China', remoteRegions: ['China'] }),
    criteria
  );
  assert.equal(china.include, false);
  assert.deepEqual(china.reject, { rule: 'region', detail: 'China' });

  const anywhere = matchJob(
    job({ title: 'Full Stack Engineer (China)', location: 'Remote · China', remoteRegions: ['China'] }),
    { ...criteria, remoteFrom: ['Anywhere'] }
  );
  assert.equal(anywhere.include, true);

  const empty = matchJob(
    job({ title: 'Full Stack Engineer (China)', location: 'Remote · China', remoteRegions: ['China'] }),
    { ...criteria, remoteFrom: [] }
  );
  assert.equal(empty.include, true);

  const himalayas = fixtureHimalayasRole();
  const beyondFirstFour = matchJob(himalayas, criteria);
  assert.equal(beyondFirstFour.include, true);
});

function fixtureHimalayasRole(): ScrapedJob {
  const restrictions = [
    'Anguilla',
    'Antigua and Barbuda',
    'Argentina',
    'Aruba',
    'Poland',
    'Bahamas',
    'Barbados',
    'Belize',
    'Bermuda',
    'Bolivia',
    'Bonaire, Sint Eustatius and Saba',
    'Brazil',
    'Cayman Islands',
    'Chile',
    'Colombia',
    'Costa Rica',
    'Cuba',
    'Dominica',
    'Dominican Republic',
    'Ecuador',
    'El Salvador',
    'Falkland Islands (Malvinas)',
    'Grenada',
    'Guatemala',
    'Guyana',
    'Haiti',
    'Honduras',
    'Jamaica',
    'Mexico',
    'Montserrat',
    'Nicaragua',
    'Panama',
    'Paraguay',
    'Peru',
    'Puerto Rico',
    'Saint Kitts and Nevis',
    'Saint Lucia',
    'Saint Vincent and the Grenadines',
    'South Georgia and the South Sandwich Islands',
    'Suriname',
    'Trinidad and Tobago',
    'Turks and Caicos Islands',
    'Uruguay',
    'Venezuela',
    'Virgin Islands, British',
    'Virgin Islands, U.S.',
  ];
  return job({
    title: 'Senior Full Stack Engineer',
    location: `Remote · ${restrictions.slice(0, 4).join(', ')} + ${restrictions.length - 4} more`,
    remoteRegions: restrictions,
  });
}
