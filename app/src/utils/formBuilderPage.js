// src/utils/formBuilderPage.js
//
// The admin page that hosts the Form.io builder. It is the only page that
// needs 'unsafe-eval' in its Content-Security-Policy (Form.io compiles
// templates with new Function). Every other page keeps the strict policy.

/**
 * @param {string} requestPath - req.path, without query string
 * @returns {boolean}
 */
export function isFormBuilderPage(requestPath) {
  const path = String(requestPath).toLowerCase();

  // "/admin" and "/admin/" are served as forms.html (static "index").
  return path === "/admin" || path === "/admin/" || path === "/admin/forms.html";
}
