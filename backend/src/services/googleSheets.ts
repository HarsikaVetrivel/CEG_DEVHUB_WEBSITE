import { createSign } from 'crypto';

import { env } from '../config/env.js';

export type HackathonSheetRow = {
  rowNumber: number;
  values: Record<string, string>;
};

type GoogleTokenResponse = {
  access_token: string;
  expires_in: number;
};

type SpreadsheetMetadata = {
  sheets?: Array<{ properties?: { title?: string } }>;
};

type ValuesResponse = {
  values?: unknown[][];
};

type GoogleApiError = {
  error?: { message?: string };
};

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SHEETS_API_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets.readonly';
const SHEET_COLUMN_RANGE = 'A:AZ';

const HEADER_ALIASES: Record<string, string[]> = {
  externalSourceId: ['external source id', 'source id', 'event id', 'hackathon id', 'id'],
  name: ['name', 'title', 'event name', 'hackathon name', 'event title'],
  organizer: ['organizer', 'organiser', 'organization', 'organisation', 'host'],
  description: ['description', 'details', 'about', 'event description'],
  registrationUrl: [
    'registration url',
    'registration link',
    'registrationurl',
    'apply url',
    'application link',
    'register link',
    'url',
  ],
  startDate: ['start date', 'event start date', 'start', 'event date'],
  endDate: ['end date', 'event end date', 'end'],
  registrationDeadline: [
    'registration deadline',
    'registration end date',
    'deadline',
    'application deadline',
    'closing date',
    'last date to register',
  ],
  location: ['location', 'venue', 'city'],
  mode: ['mode', 'event mode', 'format'],
  domains: [
    'domains',
    'domain',
    'category',
    'categories',
    'theme / category',
    'track',
    'tracks',
  ],
  eligibility: [
    'eligibility',
    'who can apply',
    'eligible participants',
    'participation restriction',
  ],
  minimumTeamSize: ['minimum team size', 'min team size', 'team size min', 'team min'],
  maximumTeamSize: ['maximum team size', 'max team size', 'team size max', 'team max'],
  teamSize: ['team size', 'team size range', 'team eligibility'],
  prizeDetails: ['prize details', 'prizes', 'prize', 'prize pool', 'rewards'],
  requiredSkills: ['required skills', 'skills', 'tags'],
  sourceType: ['source type', 'source', 'platform'],
  sourceUrl: ['source url', 'source link', 'event url', 'official url'],
  lifecycleStatus: ['lifecycle status', 'event status'],
};

let cachedAccessToken = '';
let cachedTokenExpiresAt = 0;

const normalizeHeader = (value: string): string =>
  value.trim().toLowerCase().replace(/[^a-z0-9]/g, '');

export const resolveSheetHeaders = (headerValues: string[]): Map<string, number> => {
  const headers = new Map<string, number>();
  for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
    const normalizedAliases = new Set(aliases.map(normalizeHeader));
    const index = headerValues.findIndex((header) => normalizedAliases.has(normalizeHeader(header)));
    if (index >= 0) headers.set(field, index);
  }
  return headers;
};

const base64Url = (value: string): string => Buffer.from(value).toString('base64url');

const sheetsConfig = () => {
  const missing = [
    !env.GOOGLE_SHEETS_SPREADSHEET_ID && 'GOOGLE_SHEETS_SPREADSHEET_ID',
    !env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL && 'GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL',
    !env.GOOGLE_SHEETS_PRIVATE_KEY && 'GOOGLE_SHEETS_PRIVATE_KEY',
  ].filter(Boolean);

  if (missing.length) {
    throw new Error(`Google Sheets integration is missing: ${missing.join(', ')}.`);
  }

  return {
    spreadsheetId: env.GOOGLE_SHEETS_SPREADSHEET_ID,
    serviceAccountEmail: env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL,
    privateKey: env.GOOGLE_SHEETS_PRIVATE_KEY,
  };
};

const responseError = async (response: Response, service: string): Promise<Error> => {
  const body = await response.text();
  let message = body.slice(0, 400);
  try {
    const parsed = JSON.parse(body) as GoogleApiError;
    if (parsed.error?.message) message = parsed.error.message;
  } catch {
    // Keep the bounded response body when the remote service does not return JSON.
  }
  return new Error(`${service} request failed with HTTP ${response.status}: ${message}`);
};

const createAccessToken = async (): Promise<string> => {
  if (cachedAccessToken && cachedTokenExpiresAt > Date.now() + 60_000) {
    return cachedAccessToken;
  }

  const { serviceAccountEmail, privateKey } = sheetsConfig();
  const issuedAt = Math.floor(Date.now() / 1000);
  const encodedHeader = base64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const encodedClaims = base64Url(
    JSON.stringify({
      iss: serviceAccountEmail,
      scope: SHEETS_SCOPE,
      aud: TOKEN_URL,
      iat: issuedAt,
      exp: issuedAt + 3600,
    }),
  );
  const signingInput = `${encodedHeader}.${encodedClaims}`;
  const signer = createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const assertion = `${signingInput}.${signer.sign(privateKey, 'base64url')}`;

  const response = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw await responseError(response, 'Google OAuth');

  const tokenResponse = (await response.json()) as GoogleTokenResponse;
  if (!tokenResponse.access_token || !Number.isFinite(tokenResponse.expires_in)) {
    throw new Error('Google OAuth returned an invalid access token response.');
  }

  cachedAccessToken = tokenResponse.access_token;
  cachedTokenExpiresAt = Date.now() + tokenResponse.expires_in * 1000;
  return cachedAccessToken;
};

const sheetsRequest = async <T>(url: string, init: RequestInit = {}): Promise<T> => {
  const token = await createAccessToken();
  const response = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...init.headers,
    },
    signal: init.signal ?? AbortSignal.timeout(20_000),
  });
  if (!response.ok) throw await responseError(response, 'Google Sheets API');
  return response.json() as Promise<T>;
};

const escapeSheetTitle = (title: string): string => `'${title.replace(/'/g, "''")}'`;

export class GoogleHackathonSheet {
  private readonly spreadsheetId: string;
  private worksheetTitle = '';

  constructor() {
    this.spreadsheetId = sheetsConfig().spreadsheetId;
  }

  private async getWorksheetTitle(): Promise<string> {
    if (this.worksheetTitle) return this.worksheetTitle;
    const metadata = await sheetsRequest<SpreadsheetMetadata>(
      `${SHEETS_API_URL}/${encodeURIComponent(this.spreadsheetId)}?fields=sheets(properties(title))`,
    );
    const titles = (metadata.sheets ?? [])
      .map((sheet) => sheet.properties?.title)
      .filter((title): title is string => Boolean(title));
    const requestedTitle = env.GOOGLE_SHEETS_WORKSHEET;
    const title = requestedTitle ? titles.find((value) => value === requestedTitle) : titles[0];
    if (!title) {
      throw new Error(
        requestedTitle
          ? `Google Sheet tab "${requestedTitle}" was not found.`
          : 'The configured Google spreadsheet has no worksheet tabs.',
      );
    }
    this.worksheetTitle = title;
    return title;
  }

  private async readRows(): Promise<{
    rows: unknown[][];
    headers: Map<string, number>;
  }> {
    const title = await this.getWorksheetTitle();
    const range = `${escapeSheetTitle(title)}!${SHEET_COLUMN_RANGE}`;
    const response = await sheetsRequest<ValuesResponse>(
      `${SHEETS_API_URL}/${encodeURIComponent(this.spreadsheetId)}/values/${encodeURIComponent(range)}`,
    );
    const rows = response.values ?? [];
    if (rows.length === 0) {
      throw new Error('The configured Google Sheet is empty; add a header row before syncing.');
    }

    const headerValues = (rows[0] ?? []).map((value) => String(value ?? ''));
    const headers = resolveSheetHeaders(headerValues);
    if (!headers.has('name') || (!headers.has('registrationUrl') && !headers.has('sourceUrl'))) {
      throw new Error(
        'The Google Sheet header row must include a Name/Title column and a Registration URL or Source URL column.',
      );
    }

    return { rows, headers };
  }

  async readHackathonRows(): Promise<HackathonSheetRow[]> {
    const { rows, headers } = await this.readRows();
    const entries: HackathonSheetRow[] = [];

    for (let index = 1; index < rows.length; index += 1) {
      const row = rows[index] ?? [];
      const values: Record<string, string> = {};
      for (const [field, columnIndex] of headers) {
        const value = row[columnIndex];
        values[field] = value === undefined || value === null ? '' : String(value).trim();
      }

      if (Object.values(values).every((value) => !value)) continue;
      entries.push({ rowNumber: index + 1, values });
    }

    return entries;
  }
}
