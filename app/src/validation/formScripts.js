// src/validation/formScripts.js
//
// Finds the places in a Form.io schema where a form designer has typed
// JavaScript. A form with such a field would run that code in the browser of
// everyone who opens the form, so by default such forms are not accepted
// (see ALLOW_FORM_SCRIPTS in config.js).
//
// Only fields that hold code are looked for. These are not scripts, and are
// left alone: required, min/max length, patterns, fixed lists of options,
// simple conditions ("show when X equals Y"), and JSON Logic (an object, run
// by a library that can not run code).

import { walkSchema } from "./schemaWalk.js";

const MAX_FINDINGS = 50;

const isObject = (value) => value !== null && typeof value === "object";
const isCode = (value) => typeof value === "string" && value.trim() !== "";

// Settings that hold a date. Form.io treats a text containing "moment(" as code
// and runs it, so only a plain date (or nothing) is accepted.
const DATE_SETTINGS = Object.freeze(["minDate", "maxDate", "defaultDate"]);

const PLAIN_DATE = [
  // 2026-12-02, 2026-12-02T10:30, 2026-12-02T10:30:00.000+01:00, ...Z
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/,
  // 12/02/2026
  /^\d{1,2}\/\d{1,2}\/\d{4}$/
];

function isPlainDateSetting(value) {
  if (typeof value !== "string") return true;

  const text = value.trim();
  return text === "" || PLAIN_DATE.some((pattern) => pattern.test(text));
}

// Where each kind of script is found in the Form.io builder.
const LABELS = Object.freeze({
  customDefaultValue: "Data tab: Custom Default Value",
  calculateValue: "Data tab: Calculated Value (JavaScript)",
  customConditional: "Conditional tab: Advanced Conditions",
  validateCustom: "Validation tab: Custom Validation",
  dataCustom: "Data tab: Custom data source",
  logicTrigger: "Logic tab: JavaScript trigger",
  logicAction: "Logic tab: script action",
  buttonCustom: "Button: custom action",
  dateExpression: "Min/Max/Default date written as code (use a plain date)"
});

// Logic actions whose value is code, and the field that holds it.
const ACTION_CODE_FIELDS = Object.freeze({
  customAction: "customAction",
  value: "value",
  mergeComponentSchema: "schemaDefinition"
});

function findInLogic(logic, add) {
  if (!Array.isArray(logic)) return;

  for (const rule of logic) {
    if (!isObject(rule)) continue;

    const trigger = rule.trigger;
    if (isObject(trigger) && trigger.type === "javascript" && isCode(trigger.javascript)) {
      add("logicTrigger");
    }

    if (!Array.isArray(rule.actions)) continue;

    for (const action of rule.actions) {
      if (!isObject(action)) continue;

      const codeField = Object.hasOwn(ACTION_CODE_FIELDS, action.type)
        ? ACTION_CODE_FIELDS[action.type]
        : null;

      if (codeField && isCode(action[codeField])) {
        add("logicAction");
      }
    }
  }
}

/**
 * @param {*} schema - The Form.io schema of a form version.
 * @returns {Array<{component: string, field: string, where: string}>} One
 *   entry per script found: the key of the component, and where in the
 *   builder to look. At most 50.
 */
export function findFormScripts(schema) {
  const findings = [];
  const seen = new Set();

  for (const { node, owner } of walkSchema(schema)) {
    if (findings.length >= MAX_FINDINGS) break;

    // The code fields are checked on EVERY object, not only on objects with a
    // string "type". Form.io builds a plain component when "type" is missing or
    // unknown (Components.create), and that component runs calculateValue,
    // customDefaultValue, validate.custom, customConditional and logic just the
    // same. All objects are also searched for further components inside them
    // (components, columns, rows, tabs, ...).
    const isComponent = typeof node.type === "string";
    const component =
      typeof node.key === "string" ? node.key : owner ?? (isComponent ? node.type : "form");

    const add = (field) => {
      const id = `${component}:${field}`;
      if (seen.has(id)) return;

      seen.add(id);
      findings.push({ component: component.slice(0, 100), field, where: LABELS[field] });
    };

    if (isCode(node.customDefaultValue)) add("customDefaultValue");
    if (isCode(node.calculateValue)) add("calculateValue");
    if (isCode(node.customConditional)) add("customConditional");
    if (isCode(node.validate?.custom)) add("validateCustom");
    if (isCode(node.data?.custom)) add("dataCustom");
    if (node.action === "custom" && isCode(node.custom)) add("buttonCustom");

    findInLogic(node.logic, add);

    // Minimum, maximum and default dates are evaluated as code by Form.io when
    // they contain "moment(". Only plain dates are accepted. These settings sit
    // on the component, in "widget" and in "datePicker", so every object is
    // looked at, not only components.
    for (const name of DATE_SETTINGS) {
      if (Object.hasOwn(node, name) && !isPlainDateSetting(node[name])) add("dateExpression");
    }
  }

  return findings;
}

/**
 * @param {Array<{component: string, where: string}>} findings
 * @returns {string} A short message for the person who built the form.
 */
export function describeFormScripts(findings) {
  const shown = findings
    .slice(0, 5)
    .map((finding) => `"${finding.component}" (${finding.where})`)
    .join(", ");

  const more = findings.length > 5 ? ` and ${findings.length - 5} more` : "";

  return (
    `The form contains script, which is not allowed: ${shown}${more}. ` +
    "Remove the script, or use a simple condition or JSON Logic instead."
  );
}
