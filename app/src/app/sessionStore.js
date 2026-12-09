// src/app/sessionStore.js
//
// In-memory session store for admin authentication.
// Sessions are keyed by a 64-character hex token (32 random bytes). A session
// ends in two ways:
//   - idle: no request for SESSION_IDLE_MINUTES (renewed by every request)
//   - age:  SESSION_MAX_HOURS after login, however active it has been, so a
//           stolen session cookie can not be kept alive for ever
// A background timer periodically purges stale entries, and an LRU eviction
// policy prevents unbounded growth.
import crypto from "node:crypto";
import config from "./config.js";

// Active sessions keyed by session ID.
const SESSIONS = new Map();

// A session is invalidated after this many milliseconds of inactivity.
const SESSION_IDLE_TIMEOUT_MS = config.sessionIdleMinutes * 60 * 1000;

// ... and this many milliseconds after it was created, whatever happens.
const SESSION_MAX_AGE_MS = config.sessionMaxHours * 60 * 60 * 1000;

// Max concurrent sessions – prevents unbounded memory growth / DoS
const MAX_SESSIONS = 500;

// Purge expired sessions every 10 minutes
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;

// True when the session has been idle too long or is too old.
function isExpired(session, now) {
  return (
    now - session.lastSeenAt > SESSION_IDLE_TIMEOUT_MS ||
    now - session.createdAt > SESSION_MAX_AGE_MS
  );
}

// Removes all sessions that are idle for too long or too old.
// Called automatically on a fixed interval and before every createSession call.
function purgeExpired() {
  const now = Date.now();
  for (const [id, session] of SESSIONS) {
    if (isExpired(session, now)) {
      SESSIONS.delete(id);
    }
  }
}

// Start the background cleanup timer. unref() lets the Node.js event loop
// exit normally even if this interval is still pending.
const _cleanupTimer = setInterval(purgeExpired, CLEANUP_INTERVAL_MS);
// Allow the process to exit cleanly even if this timer is active
_cleanupTimer.unref?.();

// Creates a new session for the given username and returns it.
// Before inserting, expired sessions are purged. If the store is still at
// capacity (MAX_SESSIONS), the least-recently-seen session is evicted (LRU).
// Returns the new session object { id, username, createdAt, lastSeenAt }.
export function createSession(username) {
  // Evict expired sessions first, then enforce the cap
  purgeExpired();

  if (SESSIONS.size >= MAX_SESSIONS) {
    // Evict the oldest session by lastSeenAt
    let oldestId = null;
    let oldestTime = Infinity;
    for (const [id, session] of SESSIONS) {
      if (session.lastSeenAt < oldestTime) {
        oldestTime = session.lastSeenAt;
        oldestId = id;
      }
    }
    if (oldestId) {
      SESSIONS.delete(oldestId);
    }
  }

  const id = crypto.randomBytes(32).toString("hex");
  const now = Date.now();

  const session = {
    id,
    username,
    createdAt: now,
    lastSeenAt: now
  };

  SESSIONS.set(id, session);
  return session;
}

// Looks up a session by ID. Returns null if the session does not exist, has
// been idle too long, or is older than the maximum age (and removes it in
// those cases). On a valid hit, refreshes lastSeenAt to extend the idle window;
// the maximum age is counted from login and is never extended.
export function getSession(id) {
  const session = SESSIONS.get(id);
  if (!session) return null;

  const now = Date.now();

  if (isExpired(session, now)) {
    SESSIONS.delete(id);
    return null;
  }

  // Refresh the last-seen timestamp to keep the session alive.
  session.lastSeenAt = now;
  return session;
}

// Immediately removes a session from the store. Used on explicit logout.
// Safe to call with an ID that does not exist.
export function destroySession(id) {
  SESSIONS.delete(id);
}

// What the admin pages need to know to keep a session alive while somebody is
// working: how long it may be idle, and when it ends in any case.
export function describeSession(session) {
  return {
    idleMinutes: Math.round(SESSION_IDLE_TIMEOUT_MS / 60000),
    expiresAt: new Date(session.createdAt + SESSION_MAX_AGE_MS).toISOString()
  };
}