// src/app/config.js
//
// Reads, validates, and freezes all configuration from environment variables.
// Throws ValidationError at startup if any required value is missing or invalid,
// so misconfiguration is caught immediately rather than at runtime.
import path from "node:path";
import { ValidationError } from "./errors.js";
import { parseIpAllowList } from "../utils/ipAllowList.js";

const VALID_STORAGE_DRIVERS = new Set(["fs", "pg"]);
const VALID_PG_SSL_MODES = new Set(["disable", "require", "no-verify"]);
const VALID_SUBMISSION_VALIDATION = new Set(["off", "log", "enforce"]);

// Returns the raw string value of an environment variable, or fallback if it
// is absent or empty. All other readers delegate to this function.
function readString(name, fallback = null) {
  const value = process.env[name];
  if (value === undefined || value === null || value === "") {
    return fallback;
  }
  return String(value);
}

// Parses an environment variable as a base-10 integer.
// Throws ValidationError if the value is present but cannot be parsed.
function readInt(name, fallback) {
  const raw = readString(name, null);
  if (raw === null) {
    return fallback;
  }

  const value = Number.parseInt(raw, 10);
  if (!Number.isInteger(value)) {
    throw new ValidationError(`Environment variable ${name} must be an integer`);
  }

  return value;
}

// Parses an environment variable as a boolean.
// Accepted truthy values:  1, true, yes, on
// Accepted falsy values:   0, false, no, off
// Throws ValidationError for any other non-empty value.
function readBoolean(name, fallback = false) {
  const raw = readString(name, null);
  if (raw === null) {
    return fallback;
  }

  const normalized = raw.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;

  throw new ValidationError(`Environment variable ${name} must be a boolean`);
}

// Parses an environment variable as a whole number of 1 or more.
function readPositiveInt(name, fallback) {
  const value = readInt(name, fallback);

  if (value < 1) {
    throw new ValidationError(`Environment variable ${name} must be 1 or more`);
  }

  return value;
}

// Parses TRUST_PROXY_HOPS / TRUST_PROXY into the value of Express's
// "trust proxy" setting.
//
// TRUST_PROXY=loopback (recommended when IIS runs on the same machine) trusts
// X-Forwarded-For only from a connection that comes from this machine itself.
// Anything that reaches this server directly from the network is not believed.
//
// TRUST_PROXY_HOPS=1 trusts exactly one proxy in front of this server (IIS
// with ARR). Express then reads the address the proxy added to
// X-Forwarded-For, and ignores anything a visitor wrote before it. A direct
// connection from the network is trusted in the same way, so the port of this
// server must then be closed in the firewall.
//
// TRUST_PROXY=true trusts every X-Forwarded-For value, which a visitor can
// fake, so rate limits can be bypassed. It is kept only for existing setups
// and is used when TRUST_PROXY_HOPS is not set.
const MAX_TRUST_PROXY_HOPS = 10;

function readTrustProxy() {
  const hops = readInt("TRUST_PROXY_HOPS", 0);

  if (hops < 0 || hops > MAX_TRUST_PROXY_HOPS) {
    throw new ValidationError(
      `Environment variable TRUST_PROXY_HOPS must be between 0 and ${MAX_TRUST_PROXY_HOPS}`
    );
  }

  if (readString("TRUST_PROXY", "").trim().toLowerCase() === "loopback") {
    if (hops > 0) {
      throw new ValidationError(
        "Set either TRUST_PROXY=loopback or TRUST_PROXY_HOPS, not both"
      );
    }

    return "loopback";
  }

  if (hops > 0) {
    return hops;
  }

  return readBoolean("TRUST_PROXY", false);
}

// Parses ADMIN_ALLOWED_IPS. Not set: every address may reach the admin side
// (as before). Set: only these addresses may.
function readAdminAllowedIps() {
  const raw = readString("ADMIN_ALLOWED_IPS", null);
  if (raw === null) {
    return null;
  }

  try {
    return parseIpAllowList(raw);
  } catch (error) {
    throw new ValidationError(`Environment variable ADMIN_ALLOWED_IPS: ${error.message}`);
  }
}

const VALID_NODE_ENVS = new Set(["development", "production", "test"]);

// NODE_ENV decides the cookie name and flags, HSTS, logging and error output,
// so a missing value must not silently mean "development". The server stops
// instead, with a message that says what to set.
const nodeEnv = readString("NODE_ENV", null);
if (nodeEnv === null || !VALID_NODE_ENVS.has(nodeEnv)) {
  throw new ValidationError(
    `NODE_ENV must be set to one of: ${Array.from(VALID_NODE_ENVS).join(", ")}` +
    (nodeEnv === null ? " (it is not set; use production on a server)" : ` (got "${nodeEnv}")`)
  );
}

// Validate STORAGE_DRIVER early so the error message is actionable.
const storageDriver = readString("STORAGE_DRIVER", "fs");
if (!VALID_STORAGE_DRIVERS.has(storageDriver)) {
  throw new ValidationError(
    `STORAGE_DRIVER must be one of: ${Array.from(VALID_STORAGE_DRIVERS).join(", ")}`
  );
}

// Validate PG_SSL_MODE early so the error message is actionable.
const pgSslMode = readString("PG_SSL_MODE", "disable");
if (!VALID_PG_SSL_MODES.has(pgSslMode)) {
  throw new ValidationError(
    `PG_SSL_MODE must be one of: ${Array.from(VALID_PG_SSL_MODES).join(", ")}`
  );
}

// Validate SUBMISSION_VALIDATION early so a typo does not silently switch the
// check off. "log" is the default: findings are logged, nothing is rejected.
const submissionValidation = readString("SUBMISSION_VALIDATION", "log").toLowerCase();
if (!VALID_SUBMISSION_VALIDATION.has(submissionValidation)) {
  throw new ValidationError(
    `SUBMISSION_VALIDATION must be one of: ${Array.from(VALID_SUBMISSION_VALIDATION).join(", ")}`
  );
}

// Frozen config object – all values are resolved once at module load time.
const config = Object.freeze({
  // General
  nodeEnv,
  port: readInt("PORT", 3000),
  // Address to listen on. Not set: all addresses of this machine (as before).
  // 127.0.0.1 makes the server reachable from this machine only, for example
  // when IIS runs on the same machine and forwards the requests.
  host: readString("HOST", null),

  // Storage driver: 'fs' (flat JSON file) or 'pg' (PostgreSQL)
  storageDriver,

  // Flat-file storage settings (used when STORAGE_DRIVER=fs)
  dataDir: path.resolve(process.cwd(), readString("DATA_DIR", "./data")),
  fsDbFileName: readString("FS_DB_FILE_NAME", "forms-db.json"),

  // PostgreSQL settings (used when STORAGE_DRIVER=pg)
  databaseUrl: readString("DATABASE_URL", null),
  pgPoolMax: readInt("PG_POOL_MAX", 10),
  pgConnectionTimeoutMs: readInt("PG_CONNECTION_TIMEOUT_MS", 5000),
  pgIdleTimeoutMs: readInt("PG_IDLE_TIMEOUT_MS", 10000),
  pgStatementTimeoutMs: readInt("PG_STATEMENT_TIMEOUT_MS", 10000),
  pgQueryTimeoutMs: readInt("PG_QUERY_TIMEOUT_MS", 10000),
  pgSslMode,

  // Address search (see routes/addresses.routes.js). It has a pool of its own,
  // so a flood of searches can not use up the connections for forms.
  addressPoolMax: readPositiveInt("ADDRESS_PG_POOL_MAX", 4),
  // A search that takes longer than this is stopped by the database.
  addressStatementTimeoutMs: readPositiveInt("ADDRESS_STATEMENT_TIMEOUT_MS", 3000),
  // Searches running or waiting for a connection at the same time. More than
  // this are turned away at once (503) instead of queueing up.
  addressMaxConcurrent: readPositiveInt("ADDRESS_MAX_CONCURRENT", 8),
  // Trust setting for reverse proxies (see readTrustProxy above): a number of
  // proxies (TRUST_PROXY_HOPS, recommended), or true/false (TRUST_PROXY).
  trustProxy: readTrustProxy(),

  // Only these addresses and networks may reach the login and the admin API
  // (a function that tests an address), or null for no restriction here.
  // A second lock behind the IP rule in IIS.
  adminAllowedIps: readAdminAllowedIps(),

  // Access log with visitor IP addresses: off unless STORE_LOGS=true
  // (production only, see server.js). The folder and how many rotated files
  // to keep apply to the log files. Files rotate daily, so 30 is about 30 days.
  storeLogs: readBoolean("STORE_LOGS", false),
  logDir: path.resolve(process.cwd(), readString("LOG_DIR", "./logs")),
  logMaxFiles: readPositiveInt("LOG_MAX_FILES", 30),

  // Rate limits, counted per visitor address (see utils/clientIp.js).
  // People on one network share one public address and so one counter.
  rateLimits: Object.freeze({
    // All other backend requests, for example loading a form (15 minutes)
    globalPer15Min: readPositiveInt("RATE_LIMIT_GLOBAL_PER_15_MIN", 600),
    // Form submissions (15 minutes)
    submissionsPer15Min: readPositiveInt("RATE_LIMIT_SUBMISSIONS_PER_15_MIN", 100),
    // Address search: one search sends a few requests (1 minute)
    addressesPerMin: readPositiveInt("RATE_LIMIT_ADDRESSES_PER_MIN", 300),
    // Failed admin logins (15 minutes)
    loginFailuresPer15Min: readPositiveInt("RATE_LIMIT_LOGIN_FAILURES_PER_15_MIN", 10)
  }),

  // Forms with script typed into them (calculated values, custom validation,
  // advanced conditions ...) are refused when saved or published, because the
  // script would run in the browser of everyone who opens the form. Set
  // ALLOW_FORM_SCRIPTS=true to accept them again. The map has a matching
  // switch in index.json (the forms tool: "allowScripts").
  allowFormScripts: readBoolean("ALLOW_FORM_SCRIPTS", false),

  // Forms that load from, or send data to, an address outside this site
  // (a button or the form sending to a URL, options fetched from a URL, file
  // upload to another storage, nested forms, address and reCAPTCHA components,
  // rich text editors) are refused in the same way. Set
  // ALLOW_FORM_EXTERNAL_ACCESS=true to accept them, and set
  // "allowExternalAccess": true on the forms tool in the map's index.json.
  allowFormExternalAccess: readBoolean("ALLOW_FORM_EXTERNAL_ACCESS", false),

  // Check of public form submissions against the published form (see
  // validation/submissionData.js): off, log (default, findings are only
  // logged) or enforce (a submission with findings is rejected).
  submissionValidation,
  // Largest accepted size of the "data" part of one submission, in KB.
  submissionMaxDataKb: readPositiveInt("SUBMISSION_MAX_DATA_KB", 64),

  // Admin sessions (see app/sessionStore.js). A session ends after this many
  // minutes without a request, and in any case after this many hours.
  sessionIdleMinutes: readPositiveInt("SESSION_IDLE_MINUTES", 30),
  sessionMaxHours: readPositiveInt("SESSION_MAX_HOURS", 8),

  // Allowed CORS origin. When null, the CORS middleware is not applied.
  corsOrigin: readString("CORS_ORIGIN", null),

  // Admin credentials. The password is stored as a bcrypt hash.
  // Both values are required – the server will not start without them.
  adminBasicAuthUser: readString("ADMIN_BASIC_AUTH_USER", null),
  adminBasicAuthPassHash: readString("ADMIN_BASIC_AUTH_PASS_HASH", null)
});

// DATABASE_URL is mandatory when using the PostgreSQL driver.
if (config.storageDriver === "pg" && !config.databaseUrl) {
  throw new ValidationError(
    "DATABASE_URL is required when STORAGE_DRIVER=pg"
  );
}

// Fail fast if admin credentials are missing rather than allowing the server
// to start in a state where login would always fail.
if (!config.adminBasicAuthUser) {
  throw new ValidationError("ADMIN_BASIC_AUTH_USER must be set");
}
if (!config.adminBasicAuthPassHash) {
  throw new ValidationError("ADMIN_BASIC_AUTH_PASS_HASH must be set");
}

export default config;