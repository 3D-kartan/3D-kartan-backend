// src/validation/submissionData.js
//
// Checks the "data" of a public form submission against the published form.
//
// Why: the public submission endpoint is open to everyone, so without a check
// anyone can store arbitrary data (any field names, huge or deeply nested
// values) in the database. This does not stop a determined sender from
// posting values that look valid, but it keeps out data that no real form
// could have produced.
//
// The checks are deliberately lenient, because a form is built by an admin
// with any Form.io component and a wrongly rejected submission is a lost
// report:
//   - field names: only names that exist somewhere in the form
//   - simple types for the common components (text, number, checkbox ...)
//   - the options of radio, select and select boxes with a fixed list
//   - limits on size, depth, number of fields and length of text
// Required fields and patterns are not checked; the form in the browser does
// that, and this check is about the shape of the data, not about its quality.
//
// Nothing here throws on bad input. The caller decides what to do with the
// findings (see SUBMISSION_VALIDATION in config.js).

export const SUBMISSION_LIMITS = Object.freeze({
  maxDepth: 12,
  maxFields: 2000,
  maxKeyLength: 200,
  maxArrayLength: 500,
  maxStringLength: 20000
});

const MAX_FINDINGS = 20;
const MAX_SCHEMA_NODES = 20000;
const MAX_PATH_LENGTH = 80;

// Components whose child components are stored inside the component's own
// value, so the children are not top-level fields.
const NESTING_TYPES = new Set([
  "container", "datagrid", "editgrid", "tree", "form", "datamap", "survey"
]);

// Components that legitimately hold long text (images as data URLs, files).
const LONG_VALUE_TYPES = new Set(["signature", "file", "hidden", "datamap"]);

// Components that hold large values by design: images as data URLs, files.
// A form with one of them is not held to the size limit for "data" (the limit
// on the whole request still applies).
const ATTACHMENT_TYPES = new Set(["signature", "file"]);

const TEXT_TYPES = new Set([
  "textfield", "textarea", "email", "url", "phoneNumber", "password",
  "datetime", "day", "time"
]);

const NUMBER_TYPES = new Set(["number", "currency"]);

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const isPrimitive = (value) =>
  typeof value === "string" || typeof value === "number" || typeof value === "boolean";

function shortPath(path) {
  return String(path).slice(0, MAX_PATH_LENGTH);
}

// ---------------------------------------------------------------------------
// Reading the form
// ---------------------------------------------------------------------------

function optionValues(list) {
  if (!Array.isArray(list)) return null;

  const values = new Set();
  for (const option of list) {
    // An option with an empty value is Form.io's placeholder for a list that
    // has not been filled in, and an empty answer is always accepted anyway.
    if (isPlainObject(option) && isPrimitive(option.value) && option.value !== "") {
      values.add(String(option.value));
    }
  }

  // No usable list: do not check the options.
  return values.size > 0 ? values : null;
}

// Options typed into the form itself. Options that come from a URL, a
// resource, JSON or a script are not known here.
function hasFixedOptions(component) {
  return component.dataSrc === undefined || component.dataSrc === "values";
}

// A rule only where the shape of the value is certain. When in doubt there is
// no rule: a wrongly rejected submission is a lost report.
function buildRule(component) {
  const { type } = component;
  const multiple = component.multiple === true;

  // A value worked out by a script can have any shape.
  if (component.calculateValue) return null;

  if (TEXT_TYPES.has(type)) {
    // A text area can hold JSON (an object) instead of text.
    if (component.as === "json") return null;

    // The length of formatted text (an editor) is counted differently.
    const plain = !component.editor && !component.wysiwyg;
    const max = component.validate?.maxLength;

    return {
      kind: "text",
      multiple,
      maxLength: plain && Number.isInteger(max) && max > 0 ? max : null
    };
  }

  if (NUMBER_TYPES.has(type)) return { kind: "number", multiple };

  if (type === "checkbox") {
    // In radio mode the value is the text set on the checkbox, not true/false.
    if (component.inputType === "radio") return null;
    return { kind: "boolean", multiple: false };
  }

  if (type === "radio") {
    return {
      kind: "option",
      multiple: false,
      options: hasFixedOptions(component) ? optionValues(component.values) : null
    };
  }

  if (type === "select") {
    return {
      kind: "option",
      multiple,
      options: hasFixedOptions(component) ? optionValues(component.data?.values) : null
    };
  }

  if (type === "selectboxes") {
    return {
      kind: "boxes",
      multiple: false,
      options: hasFixedOptions(component) ? optionValues(component.values) : null
    };
  }

  return null;
}

/**
 * Reads which fields a form has, and what each simple field may contain.
 *
 * @param {object} schema - The Form.io schema of the published version.
 * @returns {{fieldNames: Set<string>, rules: Map<string, object>,
 *            longValueFields: Set<string>, hasAttachments: boolean,
 *            componentCount: number}}
 */
export function readFormFields(schema) {
  // "submit" is the value of the submit button, which Form.io always sends.
  const fieldNames = new Set(["submit"]);
  const candidates = new Map();
  const ambiguous = new Set();
  const longValueFields = new Set();
  let hasAttachments = false;
  let componentCount = 0;
  let visited = 0;

  const stack = [{ node: schema?.components, nested: false }];

  while (stack.length > 0) {
    const { node, nested } = stack.pop();

    if (++visited > MAX_SCHEMA_NODES) break;

    if (Array.isArray(node)) {
      for (const item of node) stack.push({ node: item, nested });
      continue;
    }

    if (!isPlainObject(node)) continue;

    const type = typeof node.type === "string" ? node.type : null;

    if (type !== null && typeof node.key === "string" && node.key !== "") {
      ++componentCount;

      // A key with dots ("address.street") is stored under its first part.
      const field = node.key.split(".")[0];
      fieldNames.add(field);

      if (LONG_VALUE_TYPES.has(type)) longValueFields.add(field);
      if (ATTACHMENT_TYPES.has(type)) hasAttachments = true;

      // Only plain top-level fields get type rules. A key used twice, or one
      // inside a container or data grid, is not checked in detail.
      if (!nested && !node.key.includes(".")) {
        if (candidates.has(field)) ambiguous.add(field);
        else candidates.set(field, node);
      }
    }

    const childrenAreNested = nested || (type !== null && NESTING_TYPES.has(type));

    for (const property of ["components", "columns", "rows"]) {
      if (Array.isArray(node[property])) {
        stack.push({ node: node[property], nested: childrenAreNested });
      }
    }
  }

  const rules = new Map();
  for (const [field, component] of candidates) {
    if (ambiguous.has(field)) continue;

    const rule = buildRule(component);
    if (rule) rules.set(field, rule);
  }

  return { fieldNames, rules, longValueFields, hasAttachments, componentCount };
}

// Published versions do not change, so what was read from one is kept.
const MAX_CACHED_FORMS = 100;
const cache = new Map();

export function readFormFieldsCached(versionId, schema) {
  if (typeof versionId !== "string" || versionId === "") {
    return readFormFields(schema);
  }

  const cached = cache.get(versionId);
  if (cached) return cached;

  const fields = readFormFields(schema);

  if (cache.size >= MAX_CACHED_FORMS) {
    cache.delete(cache.keys().next().value);
  }
  cache.set(versionId, fields);

  return fields;
}

// ---------------------------------------------------------------------------
// Checking a submission
// ---------------------------------------------------------------------------

function checkSingle(rule, value) {
  switch (rule.kind) {
    case "text":
      // Text only. Never a number, an object or a list.
      if (typeof value !== "string") return "wrong-type";
      if (rule.maxLength !== null && value.length > rule.maxLength) return "too-long";
      return null;

    case "number":
      // An empty number field can arrive as an empty text.
      if (value === "") return null;
      if (typeof value === "number") return Number.isFinite(value) ? null : "wrong-type";
      // A number written as text, for example "42".
      if (typeof value === "string" && value.trim() !== "" && Number.isFinite(Number(value))) {
        return null;
      }
      return "wrong-type";

    case "boolean":
      return typeof value === "boolean" || value === "" ? null : "wrong-type";

    case "option":
      if (!isPrimitive(value)) return "wrong-type";
      if (rule.options && value !== "" && !rule.options.has(String(value))) {
        return "unknown-option";
      }
      return null;

    case "boxes":
      if (!isPlainObject(value)) return "wrong-type";
      for (const [name, checked] of Object.entries(value)) {
        if (typeof checked !== "boolean") return "wrong-type";
        if (rule.options && !rule.options.has(name)) return "unknown-option";
      }
      return null;

    default:
      return null;
  }
}

function checkField(rule, value) {
  // Empty values are normal: a field that was left empty.
  if (value === null || value === undefined) return null;

  // A field that allows several values sends a list. A single value in its
  // place is accepted too and checked in the same way.
  if (rule.multiple && Array.isArray(value)) {
    for (const item of value) {
      if (item === null || item === undefined) continue;

      const finding = checkSingle(rule, item);
      if (finding) return finding;
    }

    return null;
  }

  return checkSingle(rule, value);
}

/**
 * @param {*} data - The submitted "data" value.
 * @param {ReturnType<typeof readFormFields>} fields
 * @param {{maxDataBytes: number}} options
 * @returns {Array<{rule: string, path: string}>} Findings, at most 20. The
 *   path is a field name only, never a value, so it is safe to log.
 */
export function checkSubmissionData(data, fields, { maxDataBytes }) {
  const findings = [];
  const seen = new Set();

  const add = (rule, path = "") => {
    const id = `${rule}:${path}`;
    if (findings.length >= MAX_FINDINGS || seen.has(id)) return;

    seen.add(id);
    findings.push({ rule, path: shortPath(path) });
  };

  if (!isPlainObject(data)) {
    add("wrong-type", "data");
    return findings;
  }

  // Size. Forms with a file or a signature hold large values by design, so
  // only the limit on the whole request applies to them.
  const bytes = Buffer.byteLength(JSON.stringify(data));
  if (!fields.hasAttachments && bytes > maxDataBytes) add("data-too-large");

  // Field names. A form where no field could be read is not checked here,
  // since then every name would look unknown.
  const checkNames = fields.componentCount > 0;

  for (const name of Object.keys(data)) {
    if (name.length > SUBMISSION_LIMITS.maxKeyLength) {
      add("key-too-long", name);
    } else if (checkNames && !fields.fieldNames.has(name)) {
      add("unknown-field", name);
    }
  }

  // Shape of the values: depth, number of fields, arrays and text length.
  let fieldCount = 0;
  const stack = [];

  for (const [name, value] of Object.entries(data)) {
    stack.push({
      value,
      depth: 1,
      field: name,
      longAllowed: fields.longValueFields.has(name)
    });
  }

  while (stack.length > 0) {
    const { value, depth, field, longAllowed } = stack.pop();

    if (typeof value === "string") {
      if (!longAllowed && value.length > SUBMISSION_LIMITS.maxStringLength) {
        add("string-too-long", field);
      }
      continue;
    }

    if (value === null || typeof value !== "object") continue;

    if (depth > SUBMISSION_LIMITS.maxDepth) {
      add("too-deep", field);
      continue;
    }

    if (Array.isArray(value)) {
      if (value.length > SUBMISSION_LIMITS.maxArrayLength) {
        add("array-too-long", field);
        continue;
      }

      for (const item of value) {
        stack.push({ value: item, depth: depth + 1, field, longAllowed });
      }
      continue;
    }

    for (const [key, child] of Object.entries(value)) {
      if (++fieldCount > SUBMISSION_LIMITS.maxFields) {
        add("too-many-fields", field);
        stack.length = 0;
        break;
      }

      if (key.length > SUBMISSION_LIMITS.maxKeyLength) {
        add("key-too-long", field);
        continue;
      }

      stack.push({ value: child, depth: depth + 1, field, longAllowed });
    }
  }

  // Simple types and fixed options of the common components.
  for (const [name, rule] of fields.rules) {
    if (!Object.prototype.hasOwnProperty.call(data, name)) continue;

    const finding = checkField(rule, data[name]);
    if (finding) add(finding, name);
  }

  return findings;
}

/**
 * The hard size limit for the "data" of a submission. It applies in every mode
 * of SUBMISSION_VALIDATION, also "off" and "log" (which only log findings), so
 * that the database can not be filled with large submissions by anyone who can
 * read the public form. A form with a file or a signature holds large values
 * by design, and for those only the limit on the whole request applies.
 * Never throws: if the form can not be read, the limit applies.
 *
 * @param {object} publicForm - From storage.getPublicFormById.
 * @param {object} payload - The validated request body.
 * @param {{maxDataBytes: number}} options
 * @returns {boolean} True if the submission must be refused.
 */
export function exceedsSizeLimit(publicForm, payload, { maxDataBytes }) {
  let hasAttachments = false;

  try {
    const version = publicForm?.activeVersion;

    if (version && payload.formVersionId === version.id) {
      hasAttachments = readFormFieldsCached(version.id, version.schema).hasAttachments === true;
    }
  } catch (error) {
    console.error("[submission-check] could not read the form, the size limit applies:", error);
  }

  if (hasAttachments) return false;

  return Buffer.byteLength(JSON.stringify(payload.data)) > maxDataBytes;
}

/**
 * Checks a submission against the form it was sent to. Never throws: a
 * problem in the check itself must not stop a real submission.
 *
 * @param {object} publicForm - From storage.getPublicFormById.
 * @param {object} payload - The validated request body.
 * @param {{maxDataBytes: number}} options
 * @returns {Array<{rule: string, path: string}>}
 */
export function inspectSubmission(publicForm, payload, { maxDataBytes }) {
  try {
    const version = publicForm?.activeVersion;

    // A submission for an older version is turned away by the storage layer.
    if (!version || payload.formVersionId !== version.id) return [];

    const fields = readFormFieldsCached(version.id, version.schema);

    return checkSubmissionData(payload.data, fields, { maxDataBytes });
  } catch (error) {
    console.error("[submission-check] the check failed and was skipped:", error);
    return [];
  }
}
