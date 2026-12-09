// src/utils/cspProfile.js
//
// Which Content-Security-Policy a response gets:
//   builder - the Form.io builder page: needs 'unsafe-eval' and inline styles
//   page    - the other admin pages and their files: strict, own files only
//   api     - everything else (JSON API, health check, errors): loads nothing
import { isFormBuilderPage } from "./formBuilderPage.js";

/**
 * @param {string} requestPath - req.path, without query string
 * @returns {"builder" | "page" | "api"}
 */
export function cspProfile(requestPath) {
  if (isFormBuilderPage(requestPath)) {
    return "builder";
  }

  // The static folder is matched without regard to case, so this is too.
  const path = String(requestPath).toLowerCase();

  return path === "/admin" || path.startsWith("/admin/") ? "page" : "api";
}
