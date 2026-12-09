// src/utils/accessLog.js
//
// Writes log files to a rotating file instead of letting a single file grow
// without limit:
//   - a new file every day, and also when a file passes 10 MB
//   - rotated files are gzip-compressed
//   - only the newest `maxFiles` rotated files are kept (default 30)
//
// Used for the access log (one line per request, "combined" format) and for
// the findings of the submission check. Both hold personal data (visitor IP
// addresses, field names), so the retention is a real setting, see
// LOG_MAX_FILES in .env.example.
import fs from "node:fs";
import { createStream } from "rotating-file-stream";

/**
 * @param {string} fileName - For example "access.log".
 * @param {{logDir: string, logMaxFiles: number}} options
 * @returns {import("node:stream").Writable|null} null when the log folder or
 *   file can not be created; the caller then logs to the console instead.
 */
export function createRotatingLog(fileName, { logDir, logMaxFiles }) {
  try {
    fs.mkdirSync(logDir, { recursive: true });

    const stream = createStream(fileName, {
      path: logDir,
      interval: "1d",
      size: "10M",
      compress: "gzip",
      maxFiles: logMaxFiles
    });

    // Without a listener, a write error (disk full, file locked) would be an
    // unhandled 'error' event and stop the whole server.
    stream.on("error", (error) => {
      console.error(`[log] could not write ${fileName}:`, error.message);
    });

    return stream;
  } catch (error) {
    console.error(
      `[log] could not create ${fileName} in "${logDir}":`,
      error.message
    );
    return null;
  }
}

export function createAccessLogStream(options) {
  return createRotatingLog("access.log", options);
}
