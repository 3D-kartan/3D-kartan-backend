// src/app/bodyDepth.middleware.js
//
// Refuses a JSON body that is nested too deeply. A body of a few hundred KB can
// be nested tens of thousands of levels deep, which is parsed without trouble
// but overflows the stack of the code that copies or checks it afterwards (and
// would then answer 500). Real forms and submissions are nested a few dozen
// levels at most.
import { ValidationError } from "./errors.js";

export const MAX_BODY_DEPTH = 200;

/**
 * Iterative, so the check itself can not overflow the stack.
 *
 * @param {*} value - A parsed JSON value.
 * @param {number} limit
 * @returns {boolean} True if objects or arrays are nested deeper than limit.
 */
export function exceedsDepth(value, limit = MAX_BODY_DEPTH) {
  if (value === null || typeof value !== "object") return false;

  const stack = [[value, 1]];

  while (stack.length > 0) {
    const [node, depth] = stack.pop();
    if (depth > limit) return true;

    for (const child of Object.values(node)) {
      if (child !== null && typeof child === "object") {
        stack.push([child, depth + 1]);
      }
    }
  }

  return false;
}

/** @type {import("express").RequestHandler} */
export function limitBodyDepth(req, res, next) {
  if (exceedsDepth(req.body)) {
    next(new ValidationError(`Request body is nested deeper than ${MAX_BODY_DEPTH} levels`));
    return;
  }

  next();
}
