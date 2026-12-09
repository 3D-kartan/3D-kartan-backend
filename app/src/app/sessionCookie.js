// src/app/sessionCookie.js
//
// The admin session cookie, in one place: its name, how it is set and cleared,
// and how the session ID is read from a request.
//
// In production the name is "__Host-sid". Browsers only accept a cookie with
// that prefix if it is Secure, has Path=/ and has no Domain attribute, so it
// belongs to this host only. A page on a sibling subdomain (for example
// something.your-domain.se) can not plant or overwrite it, and a plain "sid"
// cookie planted that way is ignored here. In development (plain http) the
// name stays "sid", because the prefix needs https.
import config from "./config.js";

const PRODUCTION = config.nodeEnv === "production";

export const SESSION_COOKIE_NAME = PRODUCTION ? "__Host-sid" : "sid";

// The same flags are used to set and to clear the cookie. For a "__Host-"
// cookie that matters: the browser refuses a Set-Cookie with that prefix, also
// one that removes the cookie, unless it is Secure and has Path=/.
const COOKIE_OPTIONS = Object.freeze({
  httpOnly: true,
  secure: PRODUCTION,
  sameSite: "strict",
  path: "/"
});

/**
 * @param {import("express").Request} req
 * @returns {string|undefined} The session ID the browser sent, if any.
 */
export function readSessionId(req) {
  const value = req.cookies?.[SESSION_COOKIE_NAME];
  return typeof value === "string" && value !== "" ? value : undefined;
}

// No maxAge, so it is a session cookie that goes away when the browser closes.
export function setSessionCookie(res, sessionId) {
  res.cookie(SESSION_COOKIE_NAME, sessionId, COOKIE_OPTIONS);
}

export function clearSessionCookie(res) {
  res.clearCookie(SESSION_COOKIE_NAME, COOKIE_OPTIONS);
}
