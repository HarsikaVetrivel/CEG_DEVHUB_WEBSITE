import { createHash } from 'crypto';
import mongoose from 'mongoose';

import { env } from '../config/env.js';
import Hackathon from '../models/Hackathon.js';
import User from '../models/User.js';
import { createUniqueHackathonSlug } from './admin.js';
import { GoogleHackathonSheet, type HackathonSheetRow } from './googleSheets.js';
import { mapSheetHackathon } from './sheetHackathon.js';

let importRunning = false;
let lastImportedSheetFingerprint = '';

const errorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

const hasGoogleSheetsConfiguration = (): boolean =>
  Boolean(
    env.GOOGLE_SHEETS_SPREADSHEET_ID &&
      env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL &&
      env.GOOGLE_SHEETS_PRIVATE_KEY,
  );

const existingHackathonId = async (
  externalSourceId: string,
  name: string,
  organizer: string,
  startDate: Date,
): Promise<string | null> => {
  const existingBySource = await Hackathon.findOne({ externalSourceId })
    .select('_id')
    .lean();
  if (existingBySource) return existingBySource._id.toString();

  const existingByIdentity = await Hackathon.findOne({
    normalizedName: name.trim().toLocaleLowerCase('en-US'),
    normalizedOrganizer: organizer.trim().toLocaleLowerCase('en-US'),
    startDate,
  })
    .select('_id')
    .lean();
  return existingByIdentity?._id.toString() ?? null;
};

const importRow = async (
  row: HackathonSheetRow,
  adminId: mongoose.Types.ObjectId,
): Promise<{ status: string; backendHackathonId?: string; reviewNotes?: string }> => {
  const item = mapSheetHackathon(row);
  const reviewNotes = item.reviewNotes.join('; ');

  if (item.blockingIssues.length) {
    return {
      status: 'NEEDS_REVIEW',
      reviewNotes: [...item.blockingIssues, ...item.reviewNotes].join('; '),
    };
  }

  if (!item.startDate || !item.endDate || !item.registrationDeadline) {
    return { status: 'NEEDS_REVIEW', reviewNotes: 'Required event dates are missing or invalid.' };
  }

  const existingId = await existingHackathonId(
    item.externalSourceId,
    item.name,
    item.organizer,
    item.startDate,
  );
  if (existingId) {
    return {
      status: 'DUPLICATE',
      backendHackathonId: existingId,
      reviewNotes,
    };
  }

  try {
    const slug = await createUniqueHackathonSlug(item.name, item.startDate.toISOString());
    const hackathon = await Hackathon.create({
      name: item.name,
      normalizedName: item.name.trim().toLocaleLowerCase('en-US'),
      normalizedOrganizer: item.organizer.trim().toLocaleLowerCase('en-US'),
      slug,
      organizer: item.organizer,
      description: item.description,
      registrationUrl: item.registrationUrl,
      startDate: item.startDate,
      endDate: item.endDate,
      registrationDeadline: item.registrationDeadline,
      location: item.location,
      mode: item.mode,
      domains: item.domains,
      eligibility: item.eligibility,
      minimumTeamSize: item.minimumTeamSize,
      maximumTeamSize: item.maximumTeamSize,
      prizeDetails: item.prizeDetails,
      requiredSkills: item.requiredSkills,
      lifecycleStatus: item.lifecycleStatus,
      listingStatus: 'PENDING',
      sourceType: item.sourceType,
      sourceUrl: item.sourceUrl,
      externalSourceId: item.externalSourceId,
      verificationStatus: 'UNVERIFIED',
      createdBy: adminId,
      lastUpdatedAt: new Date(),
    });

    return {
      status: 'PENDING_REVIEW',
      backendHackathonId: hackathon._id.toString(),
      reviewNotes,
    };
  } catch (error) {
    if (error instanceof mongoose.Error.ValidationError) {
      return {
        status: 'NEEDS_REVIEW',
        reviewNotes: error.message,
      };
    }

    const duplicateId = await existingHackathonId(
      item.externalSourceId,
      item.name,
      item.organizer,
      item.startDate,
    );
    if (duplicateId) {
      return { status: 'DUPLICATE', backendHackathonId: duplicateId, reviewNotes };
    }
    throw error;
  }
};

export const runHackathonImport = async (): Promise<void> => {
  if (!hasGoogleSheetsConfiguration()) {
    throw new Error(
      'Sheet monitoring requires GOOGLE_SHEETS_SPREADSHEET_ID, ' +
        'GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL, and GOOGLE_SHEETS_PRIVATE_KEY.',
    );
  }

  const sheet = new GoogleHackathonSheet();
  const rows = await sheet.readHackathonRows();
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(rows.map((row) => row.values)))
    .digest('hex');
  if (fingerprint === lastImportedSheetFingerprint) {
    console.log('[hackathon-import] Sheet is unchanged; no rows to import.');
    return;
  }

  const admin = await User.findOne({ role: 'ADMIN', isActive: true }).select('_id').lean();
  if (!admin) {
    throw new Error('Sheet rows cannot be imported because no active admin account exists.');
  }

  let inserted = 0;
  let duplicates = 0;
  let needsReview = 0;
  let importErrors = 0;
  const seenRowIdentities = new Set<string>();

  for (const row of rows) {
    const item = mapSheetHackathon(row);
    const rowIdentity = item.externalSourceId;
    if (seenRowIdentities.has(rowIdentity)) {
      duplicates += 1;
      console.info(`[hackathon-import] Skipped duplicate sheet row ${row.rowNumber}.`);
      continue;
    }
    seenRowIdentities.add(rowIdentity);

    try {
      const result = await importRow(row, admin._id);
      if (result.status === 'PENDING_REVIEW') inserted += 1;
      else if (result.status === 'DUPLICATE') duplicates += 1;
      else if (result.status === 'NEEDS_REVIEW') {
        needsReview += 1;
        console.warn(
          `[hackathon-import] Sheet row ${row.rowNumber} needs review: ${result.reviewNotes ?? 'Required fields are missing.'}`,
        );
      }
    } catch (error) {
      importErrors += 1;
      console.error(
        `[hackathon-import] Failed to import sheet row ${row.rowNumber}: ${errorMessage(error)}`,
      );
    }
  }

  if (importErrors === 0) lastImportedSheetFingerprint = fingerprint;

  console.log(
    `[hackathon-import] Checked ${rows.length} sheet row(s): ${inserted} new pending, ` +
      `${duplicates} duplicate(s), ${needsReview} requiring review, ${importErrors} error(s).`,
  );
};

export const startHackathonImportScheduler = (): void => {
  if (!hasGoogleSheetsConfiguration()) {
    console.warn(
      '[hackathon-import] Sheet monitoring is disabled until Google Sheets credentials are configured.',
    );
    return;
  }

  const run = (): void => {
    if (importRunning) {
      console.warn('[hackathon-import] Skipping poll because the previous poll is still active.');
      return;
    }
    importRunning = true;
    runHackathonImport()
      .catch((error: unknown) => {
        console.error('[hackathon-import] Sheet poll failed:', error);
      })
      .finally(() => {
        importRunning = false;
      });
  };

  run();
  const interval = setInterval(run, env.GOOGLE_SHEETS_POLL_INTERVAL_MS);
  interval.unref();
};
