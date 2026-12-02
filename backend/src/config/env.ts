
const getEnvList = (value?: string) =>
  value
    ?.split(',')
    .map((entry) => entry.trim())
    .filter(Boolean) ?? [];

const KNOWN_INSECURE_SECRETS = new Set([
  'development-session-secret-change-me',
  'changeme',
  'secret',
  'sessionsecret',
]);

const nodeEnvironment = process.env.NODE_ENV ?? 'development';
const sessionSecret = process.env.SESSION_SECRET;
const googleSheetsPollIntervalMs = Number(
  process.env.GOOGLE_SHEETS_POLL_INTERVAL_MS ?? 300_000,
);

if (!sessionSecret) {
  throw new Error(
    'SESSION_SECRET environment variable is not set. ' +
      'Generate a strong secret with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))" ' +
      'and set it in your .env file.',
  );
}

if (KNOWN_INSECURE_SECRETS.has(sessionSecret.toLowerCase().trim())) {
  throw new Error(
    'SESSION_SECRET is set to a known insecure value. ' +
      'Generate a strong secret with: node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"',
  );
}

if (sessionSecret.length < 32) {
  throw new Error(
    `SESSION_SECRET must be at least 32 characters long (currently ${sessionSecret.length}).`,
  );
}

if (
  !Number.isInteger(googleSheetsPollIntervalMs) ||
  googleSheetsPollIntervalMs < 30_000 ||
  googleSheetsPollIntervalMs > 86_400_000
) {
  throw new Error('GOOGLE_SHEETS_POLL_INTERVAL_MS must be between 30000 and 86400000.');
}

export const env = {
  NODE_ENV: nodeEnvironment,

  PORT: Number(process.env.PORT ?? 5000),

  CORS_ORIGIN: getEnvList(
    process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  ),

  MONGODB_URI:
    process.env.MONGODB_URI ??
    'mongodb://127.0.0.1:27017/ceg-dev-hub',

  SESSION_SECRET: sessionSecret,

  // ── App URL — used in email reset links ─────────────────────
  APP_URL: process.env.APP_URL ?? 'http://localhost:5173',

  // ── Brevo Email API configuration ──────────────────────────
  BREVO_API_KEY: process.env.BREVO_API_KEY ?? '',

  EMAIL_FROM: process.env.EMAIL_FROM ?? '',

  // ── SMTP configuration — retained for compatibility ────────
  SMTP_HOST: process.env.SMTP_HOST,

  SMTP_PORT: Number(process.env.SMTP_PORT ?? 587),

  SMTP_SECURE: process.env.SMTP_SECURE === 'true',

  SMTP_USER: process.env.SMTP_USER,

  SMTP_PASS: process.env.SMTP_PASS,

  SMTP_FROM:
    process.env.SMTP_FROM ??
    'CEG DEV HUB <noreply@cegdevhub.local>',

  // ── Google Sheets hackathon monitoring ─────────────────────
  GOOGLE_SHEETS_SPREADSHEET_ID:
    process.env.GOOGLE_SHEETS_SPREADSHEET_ID ?? '1KBYA3HGRXM5FsmbU84S3XOislGFerRLaPEX0vHMK1Ww',
  GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL: process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_EMAIL ?? '',
  GOOGLE_SHEETS_PRIVATE_KEY: (process.env.GOOGLE_SHEETS_PRIVATE_KEY ?? '').replace(/\\n/g, '\n'),
  GOOGLE_SHEETS_WORKSHEET: process.env.GOOGLE_SHEETS_WORKSHEET ?? '',
  GOOGLE_SHEETS_POLL_INTERVAL_MS: googleSheetsPollIntervalMs,
};

// ── Warn about missing email config at startup (dev only) ───────────
if (nodeEnvironment !== 'test') {
  if (!process.env.BREVO_API_KEY) {
    console.warn(
      '[Config Warning] BREVO_API_KEY is not set — password-reset and reminder emails will fail. ' +
      'Add it to your .env file (see .env.example).',
    );
  }
  if (!process.env.EMAIL_FROM) {
    console.warn(
      '[Config Warning] EMAIL_FROM is not set — password-reset and reminder emails will fail. ' +
      'Add it to your .env file (see .env.example).',
    );
  }
}
