import { describe, expect, it } from 'vitest';

import { resolveSheetHeaders } from '../src/services/googleSheets.js';
import { mapSheetHackathon } from '../src/services/sheetHackathon.js';
import type { HackathonSheetRow } from '../src/services/googleSheets.js';

const createRow = (values: Record<string, string>): HackathonSheetRow => ({
  rowNumber: 2,
  values: {
    name: 'Student Buildathon',
    organizer: 'Example Organization',
    description: 'Build and present a working product.',
    registrationUrl: 'https://example.org/register',
    sourceUrl: 'https://example.org/hackathon',
    startDate: '2027-01-10T09:00:00+05:30',
    endDate: '2027-01-11T18:00:00+05:30',
    registrationDeadline: '2027-01-05T23:59:00+05:30',
    location: 'Chennai',
    mode: 'Offline',
    domains: 'AI/ML, Web Development',
    eligibility: 'Open to university students.',
    minimumTeamSize: '2',
    maximumTeamSize: '4',
    prizeDetails: 'Cash prizes and certificates.',
    requiredSkills: 'TypeScript, Machine Learning',
    sourceType: 'API',
    ...values,
  },
});

describe('Google Sheet hackathon mapping', () => {
  it('recognizes the scraper script column headers', () => {
    const headers = resolveSheetHeaders([
      'Hackathon Name',
      'Platform',
      'Theme / Category',
      'Organizer',
      'Prize Pool',
      'Mode',
      'Team Eligibility',
      'Registration Link',
      'Participation Restriction',
      'Location',
      'Start Date',
      'End Date',
      'Registration Deadline',
      'Scraped At',
    ]);

    expect(headers.get('name')).toBe(0);
    expect(headers.get('sourceType')).toBe(1);
    expect(headers.get('domains')).toBe(2);
    expect(headers.get('organizer')).toBe(3);
    expect(headers.get('prizeDetails')).toBe(4);
    expect(headers.get('teamSize')).toBe(6);
    expect(headers.get('registrationUrl')).toBe(7);
    expect(headers.get('eligibility')).toBe(8);
    expect(headers.get('startDate')).toBe(10);
    expect(headers.get('endDate')).toBe(11);
    expect(headers.get('registrationDeadline')).toBe(12);
  });

  it('maps complete agent rows to supported application fields', () => {
    const mapped = mapSheetHackathon(
      createRow({}),
      new Date('2026-12-01T00:00:00Z'),
    );

    expect(mapped.name).toBe('Student Buildathon');
    expect(mapped.organizer).toBe('Example Organization');
    expect(mapped.registrationUrl).toBe('https://example.org/register');
    expect(mapped.sourceUrl).toBe('https://example.org/hackathon');
    expect(mapped.startDate?.toISOString()).toBe('2027-01-10T03:30:00.000Z');
    expect(mapped.mode).toBe('OFFLINE');
    expect(mapped.domains).toEqual(['AI/ML', 'Web Development']);
    expect(mapped.minimumTeamSize).toBe(2);
    expect(mapped.maximumTeamSize).toBe(4);
    expect(mapped.lifecycleStatus).toBe('REGISTRATION_OPEN');
    expect(mapped.blockingIssues).toEqual([]);
  });

  it('creates a stable unique source ID when the agent does not provide one', () => {
    const first = mapSheetHackathon(createRow({}));
    const second = mapSheetHackathon(createRow({}));
    const differentEvent = mapSheetHackathon(createRow({ name: 'Another Buildathon' }));

    expect(first.externalSourceId).toBe(second.externalSourceId);
    expect(first.externalSourceId).not.toBe(differentEvent.externalSourceId);
  });

  it('flags rows with missing required dates or invalid links', () => {
    const mapped = mapSheetHackathon(
      createRow({ registrationUrl: 'javascript:alert(1)', startDate: '', endDate: '' }),
    );

    expect(mapped.blockingIssues).toContain('A valid HTTP(S) registration URL is required.');
    expect(mapped.blockingIssues).toContain(
      'Valid start and end dates are required.',
    );
  });

  it('accepts a blank registration deadline but rejects an invalid supplied deadline', () => {
    const withoutDeadline = mapSheetHackathon(
      createRow({ registrationDeadline: '' }),
      new Date('2026-12-01T00:00:00Z'),
    );
    const invalidDeadline = mapSheetHackathon(
      createRow({ registrationDeadline: 'not-a-date' }),
      new Date('2026-12-01T00:00:00Z'),
    );

    expect(withoutDeadline.registrationDeadline).toBeNull();
    expect(withoutDeadline.blockingIssues).toEqual([]);
    expect(invalidDeadline.blockingIssues).toContain('Registration deadline is invalid.');
  });

  it('maps the scraper mode label "In Person" to OFFLINE', () => {
    expect(mapSheetHackathon(createRow({ mode: 'In Person' })).mode).toBe('OFFLINE');
  });

  it('accepts spreadsheet serial dates and a combined team-size range', () => {
    const mapped = mapSheetHackathon(
      createRow({
        startDate: '46397',
        endDate: '46398',
        registrationDeadline: '46395',
        minimumTeamSize: '',
        maximumTeamSize: '',
        teamSize: '2 - 5 members',
      }),
    );

    expect(mapped.startDate?.toISOString()).toBe('2027-01-10T00:00:00.000Z');
    expect(mapped.minimumTeamSize).toBe(2);
    expect(mapped.maximumTeamSize).toBe(5);
  });
});
