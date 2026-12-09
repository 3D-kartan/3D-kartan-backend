// src/app/auth.controller.js
//
// Request handlers for the admin authentication endpoints:
//   POST /api/auth/login   – validate credentials and issue a session cookie
//   POST /api/auth/logout  – destroy the session and clear the cookie
//   GET  /api/auth/me      – return the currently authenticated user
import bcrypt from "bcrypt";
import config from "./config.js";
import { ValidationError, AppError } from "./errors.js";
import { createSession, describeSession, destroySession, getSession } from "./sessionStore.js";
import { clearSessionCookie, readSessionId, setSessionCookie } from "./sessionCookie.js";

// Resolved once at module load; avoids repeated config lookups per request.
const USER = config.adminBasicAuthUser;
const PASS_HASH = config.adminBasicAuthPassHash;

// Longest username or password accepted at login (characters).
const MAX_CREDENTIAL_LENGTH = 256;

// POST /api/auth/login
// Validates the submitted username and bcrypt-hashed password against the
// values configured via environment variables. On success, creates a session
// and sets the HttpOnly session cookie (see sessionCookie.js). Responds 401 for any credential mismatch
// using a deliberately generic message to avoid username enumeration.
export async function loginHandler(req, res, next) {
  try {
    const { username, password } = req.body ?? {};

    if (!username || !password) {
      throw new ValidationError("username and password are required");
    }

    // Only text can be compared. Anything else (a number, an object) would
    // make bcrypt throw, which would answer 500. A very long password is
    // refused too, instead of being hashed.
    if (
      typeof username !== "string" ||
      typeof password !== "string" ||
      username.length > MAX_CREDENTIAL_LENGTH ||
      password.length > MAX_CREDENTIAL_LENGTH
    ) {
      throw new ValidationError("username and password must be text of reasonable length");
    }

    const usernameOk = username === USER;
    const passwordOk = await bcrypt.compare(password, PASS_HASH);

    if (!usernameOk || !passwordOk) {
      // Intentionally generic message to prevent username enumeration.
      throw new AppError("Invalid credentials", {
        statusCode: 401,
        code: "INVALID_CREDENTIALS",
        expose: true
      });
    }

    // A login always starts a new session with a new ID. If the browser still
    // holds an older session, that one ends here, so an old session ID can not
    // be kept (or planted) and then carried over into the logged-in session.
    const previousSid = readSessionId(req);
    if (previousSid) {
      destroySession(previousSid);
    }

    const session = createSession(username);

    setSessionCookie(res, session.id);

    res.status(200).json({ ok: true });
  } catch (error) {
    next(error);
  }
}

// POST /api/auth/logout
// Destroys the server-side session (if one exists) and clears the session cookie.
// Always responds 200 regardless of whether a valid session was present.
export async function logoutHandler(req, res, next) {
  try {
    const sid = readSessionId(req);

    if (sid) {
      destroySession(sid);
    }

    clearSessionCookie(res);
    res.status(200).json({ ok: true });
  } catch (error) {
    next(error);
  }
}

// GET /api/auth/me
// Returns the username of the currently authenticated user.
// Used by admin UI pages to verify session validity and display the logged-in user.
// Responds 401 if no cookie is present or the session has expired.
export async function meHandler(req, res, next) {
  try {
    const sid = readSessionId(req);
    if (!sid) {
      return res.status(401).json({ error: { code: "UNAUTHORIZED", message: "Not logged in" } });
    }

    const session = getSession(sid);
    if (!session) {
      clearSessionCookie(res);
      return res.status(401).json({ error: { code: "SESSION_EXPIRED", message: "Session expired" } });
    }

    res.status(200).json({
      user: {
        username: session.username
      },
      // Lets the admin pages keep the session alive while somebody works, and
      // warn before the maximum age ends it.
      session: describeSession(session)
    });
  } catch (error) {
    next(error);
  }
}