// src/routes/addresses.routes.js
//
// Address search: GET /3d-kartan/backend/addresses?q=...
//
// The search is public and runs a pattern match over the address table, so it
// is kept cheap and bounded:
//   - the text must be 2-100 characters, without control characters
//   - % and _ in the text are searched for as they are, not as wildcards
//   - a search is stopped by the database after a few seconds (own pool, see
//     db/pool.js), and only a few run at the same time
//   - at most 50 hits are returned
export const SEARCH_MIN_LENGTH = 2;
export const SEARCH_MAX_LENGTH = 100;
const RESULT_LIMIT = 50;

export const ADDRESS_PATH = "/3d-kartan/backend/addresses";

// The paths the route for ADDRESS_PATH answers: the path itself, with or
// without one closing slash, in any letter case (how Express matches a route).
// The rate limiting uses this to tell which requests the search counts, so the
// two must agree: a path that is left out of the general counter but is not
// answered by the search would be free of any limit.
const ADDRESS_PATH_PATTERN = new RegExp(`^${ADDRESS_PATH.replaceAll("/", "\\/")}\\/?$`, "i");

/**
 * @param {string} path - The path of a request, as received (not decoded).
 * @returns {boolean}
 */
export function isAddressSearchPath(path) {
  return ADDRESS_PATH_PATTERN.test(path);
}

// PostgreSQL: query canceled, which is also what a statement timeout gives.
const PG_QUERY_CANCELED = "57014";

const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;

/**
 * Makes a text safe to use inside a LIKE/ILIKE pattern, with ESCAPE '!'.
 *
 * @param {string} text
 * @returns {string}
 */
export function escapeLikePattern(text) {
  return text.replace(/[!%_]/g, "!$&");
}

/**
 * @param {*} value - The q parameter of the request.
 * @returns {{term: string} | {error: string}}
 */
export function parseSearchTerm(value) {
  if (typeof value !== "string") {
    return { error: "Sökparametern måste vara en sträng." };
  }

  const term = value.trim();

  if (term.length < SEARCH_MIN_LENGTH || term.length > SEARCH_MAX_LENGTH) {
    return {
      error: `Söksträngen måste vara ${SEARCH_MIN_LENGTH}–${SEARCH_MAX_LENGTH} tecken lång.`
    };
  }

  // The database refuses a text with a NUL character, which would be a 500.
  if (CONTROL_CHARACTERS.test(term)) {
    return { error: "Söksträngen innehåller ogiltiga tecken." };
  }

  return { term };
}

const SEARCH_SQL = `
  SELECT
    td_adress,
    td_kommund,
    ST_AsGeoJSON(geom) AS geometry
  FROM addresses.addresses_p
  WHERE td_adress ILIKE $1 ESCAPE '!'
     OR td_kommund ILIKE $1 ESCAPE '!'
  LIMIT ${RESULT_LIMIT};
`;

// A search that ran out of time, or could not get a connection in time: the
// database is busy, which is not a fault in the request.
function isBusyError(error) {
  return (
    error?.code === PG_QUERY_CANCELED ||
    error?.message === "Query read timeout" ||
    /timeout exceeded when trying to connect/i.test(error?.message ?? "")
  );
}

/**
 * @param {object} options
 * @param {() => {query: Function}} options.getPool - The pool for the search.
 * @param {number} options.maxConcurrent - Searches running or waiting at once.
 * @returns {import("express").RequestHandler}
 */
export function createAddressSearchHandler({ getPool, maxConcurrent }) {
  let inFlight = 0;

  return async (req, res, next) => {
    const parsed = parseSearchTerm(req.query.q);

    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }

    if (inFlight >= maxConcurrent) {
      res.set("Retry-After", "2");
      res.status(503).json({ error: "Sökningen är upptagen. Försök igen strax." });
      return;
    }

    inFlight += 1;

    try {
      const result = await getPool().query(SEARCH_SQL, [
        `%${escapeLikePattern(parsed.term)}%`
      ]);

      res.json({
        type: "FeatureCollection",
        features: result.rows.map((row) => ({
          type: "Feature",
          geometry: JSON.parse(row.geometry),
          properties: {
            td_adress: row.td_adress,
            td_kommund: row.td_kommund
          }
        }))
      });
    } catch (error) {
      if (isBusyError(error)) {
        res.set("Retry-After", "2");
        res.status(503).json({ error: "Sökningen tog för lång tid. Försök igen." });
        return;
      }

      next(error);
    } finally {
      inFlight -= 1;
    }
  };
}
