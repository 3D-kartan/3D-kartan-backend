// src/app/sameOrigin.middleware.js
//
// Refuses requests that change something (POST, PATCH, PUT, DELETE) when the
// browser says they were started from another website.
//
// Why: the admin session is a cookie, and a browser sends it with every
// request to this server, also one that a page on another site made it send.
// The cookie is SameSite=Strict, which stops that for other sites, but not for
// another address under the same main domain (a "same-site" page). Browsers
// tell the server where a request came from in the Sec-Fetch-Site header, set
// by the browser itself so a web page can not change it:
//
//   same-origin  from this very site       -> allowed
//   none         typed in or from a bookmark -> allowed
//   same-site    from another address under the same main domain -> refused
//   cross-site   from another website      -> refused
//
// A request without the header comes from a tool (curl, a script) or a very
// old browser. Those are not a way to use someone else's browser session, so
// they are allowed; the session cookie is still needed.
//
// This works the same behind IIS/ARR, with no setting to keep in step with
// the address of the site.
import { ForbiddenError } from "./errors.js";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

export function requireSameOrigin(req, res, next) {
  if (SAFE_METHODS.has(req.method)) {
    return next();
  }

  const site = req.get("sec-fetch-site");

  if (site === undefined || site === "same-origin" || site === "none") {
    return next();
  }

  return next(new ForbiddenError("Cross-site request refused"));
}
