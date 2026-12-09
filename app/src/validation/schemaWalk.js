// src/validation/schemaWalk.js
//
// Visits every object in a Form.io schema (components, columns, rows, tabs,
// widgets, settings ...), without recursion, so that a deeply nested schema can
// not overflow the stack. Used by the checks for scripts and for access to
// outside addresses.

const DEFAULT_MAX_NODES = 200000;

const isObject = (value) => value !== null && typeof value === "object";

/**
 * @param {*} schema
 * @param {{maxNodes?: number}} [options]
 * @yields {{node: object, owner: string|null, isRoot: boolean}} Each object in
 *   the order of the form. `owner` is the key of the nearest component around
 *   it (null at the top).
 */
export function* walkSchema(schema, { maxNodes = DEFAULT_MAX_NODES } = {}) {
  if (!isObject(schema)) return;

  const stack = [{ value: schema, owner: null, isRoot: true }];
  let visited = 0;

  while (stack.length > 0 && visited < maxNodes) {
    const { value, owner, isRoot } = stack.pop();
    visited += 1;

    if (Array.isArray(value)) {
      // Pushed in reverse, so that the objects come in the order of the form.
      for (let i = value.length - 1; i >= 0; i--) {
        if (isObject(value[i])) stack.push({ value: value[i], owner, isRoot: false });
      }
      continue;
    }

    yield { node: value, owner, isRoot };

    const childOwner = typeof value.key === "string" ? value.key : owner;

    for (const child of Object.values(value).reverse()) {
      if (isObject(child)) stack.push({ value: child, owner: childOwner, isRoot: false });
    }
  }
}
