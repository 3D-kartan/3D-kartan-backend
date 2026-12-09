// scripts/copy-vendor.js
// Copies the minified dist files from node_modules into public-admin/vendor/
// so that the admin pages can load them without any CDN dependency.
// Run with:  node scripts/copy-vendor.js
// Also runs automatically via the "postinstall" npm hook.

import { cpSync, mkdirSync, rmSync } from "node:fs";

const VENDOR_DIR = "public-admin/vendor";

mkdirSync(VENDOR_DIR, { recursive: true });

const FILES = [
  ["bootstrap/dist/css/bootstrap.min.css",        "bootstrap.min.css"],
  ["@formio/js/dist/formio.full.min.css",          "formio.full.min.css"],
  ["@formio/js/dist/formio.full.min.js",           "formio.full.min.js"],
];

// The same Form.io package and version as the map uses (@formio/js), so that
// what is built in the admin is rendered by the same code in the map.
for (const [src, dest] of FILES) {
  cpSync(`node_modules/${src}`, `${VENDOR_DIR}/${dest}`);
  console.log(`Copied  ${dest}`);
}

// The icon fonts are referenced by relative path from formio.full.min.css, so
// they must live in vendor/fonts/ to resolve correctly. The folder is emptied
// first, so that fonts of an earlier Form.io version do not stay behind.
rmSync(`${VENDOR_DIR}/fonts`, { recursive: true, force: true });
cpSync("node_modules/@formio/js/dist/fonts", `${VENDOR_DIR}/fonts`, { recursive: true });
console.log("Copied  fonts/");

// The date picker (flatpickr) and the time zone data of Form.io. Form.io loads
// them from cdn.form.io unless told otherwise; forms.js points it to this
// folder instead. Folder names follow what Form.io asks for:
// <base>/<library>/<file>. The folder is emptied first, so nothing stays behind.
const LIBS_DIR = `${VENDOR_DIR}/formio-libs`;
const FLATPICKR_DIR = `${LIBS_DIR}/flatpickr-formio`;

rmSync(LIBS_DIR, { recursive: true, force: true });
mkdirSync(FLATPICKR_DIR, { recursive: true });

for (const file of ["flatpickr.min.js", "flatpickr.min.css"]) {
  cpSync(`node_modules/flatpickr-formio/dist/${file}`, `${FLATPICKR_DIR}/${file}`);
}
cpSync("node_modules/flatpickr-formio/LICENSE.md", `${FLATPICKR_DIR}/LICENSE.md`);
cpSync("node_modules/flatpickr-formio/dist/l10n", `${FLATPICKR_DIR}/l10n`, {
  recursive: true,
  filter: (src) => !src.endsWith(".d.ts")
});

mkdirSync(`${LIBS_DIR}/moment-timezone/data/packed`, { recursive: true });
cpSync(
  "node_modules/moment-timezone/data/packed/latest.json",
  `${LIBS_DIR}/moment-timezone/data/packed/latest.json`
);
console.log("Copied  formio-libs/");

console.log("Vendor assets ready.");
