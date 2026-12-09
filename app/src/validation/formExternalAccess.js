// src/validation/formExternalAccess.js
//
// Finds the places in a Form.io schema that make the visitor's browser load
// something from, or send something to, an address outside this site. A form
// with such a setting could, for example, send everything a citizen types to
// another server, or load a script from another site. By default such forms
// are not accepted (see ALLOW_FORM_EXTERNAL_ACCESS in config.js).
//
// Not looked for here: the date picker and a few other widgets load their
// own code from the Form.io CDN, and that can not be switched off per form.

import { walkSchema } from "./schemaWalk.js";

const MAX_FINDINGS = 50;

const isText = (value) => typeof value === "string" && value.trim() !== "";
const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// Components that fetch from other servers or load outside scripts by design.
const EXTERNAL_TYPES = new Set([
  "form",        // nested form, loaded from its address
  "resource",    // a choice of records from a Form.io server
  "recaptcha",   // loaded from Google
  "address",     // Google, Azure or another address service
  "datasource",  // calls an address and keeps the answer
  "azureaddress",
  "googleaddress"
]);

// A button that sends the form to an address or starts a login.
const EXTERNAL_BUTTON_ACTIONS = new Set(["url", "webhook", "oauth"]);

// Where the list of options is fetched from an address, not typed in.
const EXTERNAL_DATA_SOURCES = new Set(["url", "resource"]);

// A file component keeps files in the form data (base64) by default.
const LOCAL_FILE_STORAGE = new Set(["", "base64"]);

const LABELS = Object.freeze({
  formAction: "Form settings: the form sends its data to an address (action)",
  componentType: "Component type that loads from outside this site",
  buttonAction: "Button: action sends to an address",
  dataSource: "Data tab: options are fetched from an address",
  fileStorage: "File: files are uploaded to another storage",
  editor: "Text area: rich text editor loaded from outside this site",
  rendererModule: "Form settings: a module that changes how Form.io works (module)",
  rendererSettings: "Form settings: HTML cleaning, component overrides or PDF (settings.sanitizeConfig, settings.components, settings.pdf, globalSettings)",
  displayType: "Form settings: display type other than form or wizard"
});

// Display types the forms tool can show. Others (for example "pdf") make Form.io
// load a document in a frame.
const PLAIN_DISPLAYS = new Set(["form", "wizard"]);

const isSet = (value) =>
  value !== undefined &&
  value !== null &&
  value !== "" &&
  !(typeof value === "object" && Object.keys(value).length === 0);

/**
 * @param {*} schema - The Form.io schema of a form version.
 * @returns {Array<{component: string, field: string, where: string}>} At most 50.
 */
export function findFormExternalAccess(schema) {
  const findings = [];
  const seen = new Set();

  for (const { node, owner, isRoot } of walkSchema(schema)) {
    if (findings.length >= MAX_FINDINGS) break;

    const isComponent = typeof node.type === "string";
    const component =
      typeof node.key === "string" ? node.key : owner ?? (isComponent ? node.type : "form");

    const add = (field) => {
      const id = `${component}:${field}`;
      if (seen.has(id)) return;

      seen.add(id);
      findings.push({ component: component.slice(0, 100), field, where: LABELS[field] });
    };

    // The top of the schema: where the whole form is sent.
    if (isRoot && isText(node.action)) add("formAction");

    // Settings on the form itself that Form.io obeys when it shows the form
    // (Webform.setForm): a module can replace templates and options, the
    // sanitize settings widen the HTML cleaning, "components" overrides
    // components, and display "pdf" shows a document in a frame. The forms
    // tool takes them out of the schema as well (safeSchema.js).
    if (isRoot) {
      if (isSet(node.module)) add("rendererModule");

      const settings = isObject(node.settings) ? node.settings : {};

      if (
        isSet(settings.sanitizeConfig) ||
        isSet(settings.components) ||
        isSet(settings.pdf) ||
        isSet(node.globalSettings)
      ) {
        add("rendererSettings");
      }

      if (isSet(node.display) && !PLAIN_DISPLAYS.has(String(node.display).toLowerCase())) add("displayType");
    }

    if (isRoot) continue;

    // A list of options from an address. Checked on every object, also one
    // without a "type" (see formScripts.js: Form.io builds a plain component
    // for those), so a missing "type" does not hide it.
    if (EXTERNAL_DATA_SOURCES.has(node.dataSrc) || isText(node.data?.url)) add("dataSource");

    if (!isComponent) continue;

    const type = node.type.toLowerCase();

    if (EXTERNAL_TYPES.has(type)) add("componentType");

    if (type === "button" && EXTERNAL_BUTTON_ACTIONS.has(node.action)) add("buttonAction");

    if (type === "file") {
      const storage = typeof node.storage === "string" ? node.storage.toLowerCase() : "";
      if (!LOCAL_FILE_STORAGE.has(storage) || isText(node.url)) add("fileStorage");
    }

    // ckeditor, quill and ace are loaded from the Form.io CDN.
    if (type === "textarea" && (isText(node.editor) || node.wysiwyg === true)) add("editor");
  }

  return findings;
}

/**
 * @param {Array<{component: string, where: string}>} findings
 * @returns {string} A short message for the person who built the form.
 */
export function describeFormExternalAccess(findings) {
  const shown = findings
    .slice(0, 5)
    .map((finding) => `"${finding.component}" (${finding.where})`)
    .join(", ");

  const more = findings.length > 5 ? ` and ${findings.length - 5} more` : "";

  return (
    `The form loads from or sends to something outside this site, which is not allowed: ${shown}${more}. ` +
    "Remove it, or use fixed options typed into the form."
  );
}
