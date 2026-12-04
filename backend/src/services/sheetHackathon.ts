import { createHash } from 'crypto';

import {
  HACKATHON_DOMAINS,
  HACKATHON_LIFECYCLE_STATUSES,
  HACKATHON_MODES,
  HACKATHON_SOURCE_TYPES,
  type HackathonDomain,
  type HackathonLifecycleStatus,
  type HackathonMode,
  type HackathonSourceType,
} from '../models/Hackathon.js';
import type { HackathonSheetRow } from './googleSheets.js';

export type MappedSheetHackathon = {
  externalSourceId: string;
  name: string;
  organizer: string;
  description: string;
  registrationUrl: string;
  sourceUrl: string;
  startDate: Date | null;
  endDate: Date | null;
  registrationDeadline: Date | null;
  location: string;
  mode: HackathonMode;
  domains: HackathonDomain[];
  eligibility: string;
  minimumTeamSize: number;
  maximumTeamSize: number;
  prizeDetails: string;
  requiredSkills: string[];
  sourceType: HackathonSourceType;
  lifecycleStatus: HackathonLifecycleStatus;
  blockingIssues: string[];
  reviewNotes: string[];
};

const domainLookup = new Map(
  HACKATHON_DOMAINS.map((domain) => [domain.toLowerCase(), domain] as const),
);
const modeLookup = new Map(
  HACKATHON_MODES.map((mode) => [mode.toLowerCase(), mode] as const),
);

const value = (row: HackathonSheetRow, field: string): string =>
  row.values[field]?.trim() ?? '';

const parseDate = (input: string): Date | null => {
  if (!input) return null;

  const numeric = Number(input);
  if (Number.isFinite(numeric) && numeric > 20_000 && numeric < 100_000) {
    const date = new Date(Date.UTC(1899, 11, 30) + numeric * 24 * 60 * 60_000);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  const date = new Date(input);
  return Number.isNaN(date.getTime()) ? null : date;
};

const parseTeamSizes = (row: HackathonSheetRow): [number, number, boolean] => {
  const minimum = Number(value(row, 'minimumTeamSize'));
  const maximum = Number(value(row, 'maximumTeamSize'));
  if (
    Number.isInteger(minimum) &&
    Number.isInteger(maximum) &&
    minimum >= 1 &&
    maximum >= minimum &&
    maximum <= 100
  ) {
    return [minimum, maximum, true];
  }

  const teamSizeRange = value(row, 'teamSize').match(/(\d+)\s*(?:-|to)\s*(\d+)/i);
  if (teamSizeRange) {
    const rangeMinimum = Number(teamSizeRange[1]);
    const rangeMaximum = Number(teamSizeRange[2]);
    if (rangeMinimum >= 1 && rangeMaximum >= rangeMinimum && rangeMaximum <= 100) {
      return [rangeMinimum, rangeMaximum, true];
    }
  }

  return [1, 1, false];
};

const parseDomains = (input: string): HackathonDomain[] => {
  const parsed = input
    .split(/[,;|]/)
    .map((domain) => domain.trim())
    .map((domain) => domainLookup.get(domain.toLowerCase()))
    .filter((domain): domain is HackathonDomain => Boolean(domain));

  return [...new Set(parsed)];
};

const parseMode = (input: string): HackathonMode | null => {
  const normalized = input.trim().toLowerCase();
  const direct = modeLookup.get(normalized);
  if (direct) return direct;
  if (normalized.includes('hybrid')) return 'HYBRID';
  if (
    normalized.includes('offline') ||
    normalized.includes('in-person') ||
    normalized.includes('in person')
  ) {
    return 'OFFLINE';
  }
  if (normalized.includes('online') || normalized.includes('virtual')) return 'ONLINE';
  return null;
};

const parseSourceType = (input: string): HackathonSourceType => {
  const normalized = input.trim().toUpperCase();
  return (HACKATHON_SOURCE_TYPES as readonly string[]).includes(normalized)
    ? (normalized as HackathonSourceType)
    : 'API';
};

const parseLifecycleStatus = (
  input: string,
  startDate: Date | null,
  endDate: Date | null,
  deadline: Date | null,
  now: Date,
): HackathonLifecycleStatus => {
  const normalized = input.trim().toUpperCase();
  if ((HACKATHON_LIFECYCLE_STATUSES as readonly string[]).includes(normalized)) {
    return normalized as HackathonLifecycleStatus;
  }
  if (startDate && endDate && now >= startDate && now <= endDate) return 'ONGOING';
  if (deadline && deadline < now) return 'REGISTRATION_CLOSED';
  if (startDate && startDate > now) return 'REGISTRATION_OPEN';
  return 'UPCOMING';
};

const validHttpUrl = (input: string): boolean => {
  try {
    const parsed = new URL(input);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
};

const splitList = (input: string): string[] =>
  [...new Set(input.split(/[,;|\n]/).map((part) => part.trim()).filter(Boolean))];

export const mapSheetHackathon = (
  row: HackathonSheetRow,
  now = new Date(),
): MappedSheetHackathon => {
  const name = value(row, 'name').slice(0, 160);
  const organizer = value(row, 'organizer').slice(0, 160);
  const registrationUrl = value(row, 'registrationUrl') || value(row, 'sourceUrl');
  const sourceUrl = value(row, 'sourceUrl') || registrationUrl;
  const startDate = parseDate(value(row, 'startDate'));
  const endDate = parseDate(value(row, 'endDate'));
  const registrationDeadline = parseDate(value(row, 'registrationDeadline'));
  const blockingIssues: string[] = [];
  const reviewNotes: string[] = [];

  if (name.length < 2) blockingIssues.push('Name/title is missing.');
  if (organizer.length < 2) blockingIssues.push('Organizer is missing.');
  if (!validHttpUrl(registrationUrl)) {
    blockingIssues.push('A valid HTTP(S) registration URL is required.');
  }
  if (!startDate || !endDate) {
    blockingIssues.push('Valid start and end dates are required.');
  } else if (endDate < startDate) {
    blockingIssues.push('Event end date is earlier than its start date.');
  }
  if (value(row, 'registrationDeadline') && !registrationDeadline) {
    blockingIssues.push('Registration deadline is invalid.');
  }

  const description =
    value(row, 'description').slice(0, 12_000) ||
    (validHttpUrl(sourceUrl) ? `See the official listing for event details: ${sourceUrl}` : '');
  if (!value(row, 'description')) reviewNotes.push('Description was missing; a source-link placeholder was used.');

  const mode = parseMode(value(row, 'mode'));
  if (!mode) reviewNotes.push('Mode was missing or unrecognized; set to ONLINE for admin review.');

  const rawLocation = value(row, 'location');
  const location = (rawLocation || (mode === 'ONLINE' ? 'Online' : 'Location not specified')).slice(
    0,
    200,
  );
  if (!rawLocation) reviewNotes.push('Location was missing; a placeholder was used.');

  const domains = parseDomains(value(row, 'domains'));
  if (domains.length === 0) reviewNotes.push('No supported domain was provided; set to Open Innovation.');

  const [minimumTeamSize, maximumTeamSize, hasValidTeamSize] = parseTeamSizes(row);
  if (!hasValidTeamSize) {
    reviewNotes.push('Team size was missing or invalid; set to 1-1.');
  }

  const eligibility =
    value(row, 'eligibility').slice(0, 1000) || 'See the official listing for eligibility details.';
  if (!value(row, 'eligibility')) reviewNotes.push('Eligibility details were missing.');

  const prizeDetails =
    value(row, 'prizeDetails').slice(0, 2000) || 'See the official listing for prize details.';
  if (!value(row, 'prizeDetails')) reviewNotes.push('Prize details were missing.');

  const idFromSheet = value(row, 'externalSourceId');
  let sourceNamespace = value(row, 'sourceType').toLocaleLowerCase('en-US') || 'agent';
  try {
    if (sourceUrl) sourceNamespace = new URL(sourceUrl).hostname.toLocaleLowerCase('en-US');
  } catch {
    // The source URL is validated separately and is optional.
  }
  const stableIdentity = [
    name.toLocaleLowerCase('en-US'),
    organizer.toLocaleLowerCase('en-US'),
    startDate?.toISOString() ?? value(row, 'startDate').toLowerCase(),
  ].join('|');
  const identity = idFromSheet
    ? `${sourceNamespace}|${idFromSheet}`
    : `${sourceNamespace}|${stableIdentity}`;
  const externalSourceId = `sheet:${createHash('sha256').update(identity).digest('hex')}`;

  return {
    externalSourceId,
    name,
    organizer,
    description,
    registrationUrl,
    sourceUrl: validHttpUrl(sourceUrl) ? sourceUrl : '',
    startDate,
    endDate,
    registrationDeadline,
    location,
    mode: mode ?? 'ONLINE',
    domains: domains.length ? domains : ['Open Innovation'],
    eligibility,
    minimumTeamSize,
    maximumTeamSize,
    prizeDetails,
    requiredSkills: splitList(value(row, 'requiredSkills')).slice(0, 50),
    sourceType: parseSourceType(value(row, 'sourceType')),
    lifecycleStatus: parseLifecycleStatus(
      value(row, 'lifecycleStatus'),
      startDate,
      endDate,
      registrationDeadline,
      now,
    ),
    blockingIssues,
    reviewNotes,
  };
};
