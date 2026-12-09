// src/app/adminAccess.middleware.js
//
// Second lock on the admin side, behind the IP rule in IIS: only requests from
// the allowed addresses (ADMIN_ALLOWED_IPS) reach the login and the admin API.
// If the address of the visitor can not be determined, the request is refused.
//
// Only the address Express resolved (req.ip, see "trust proxy") counts here. The
// fallback of getClientIp to the address of the direct connection is for the
// rate limits and the log: behind IIS it is 127.0.0.1, and a garbage
// X-Forwarded-For would otherwise make a visitor look like the server itself.
import { normalizeIp } from "../utils/clientIp.js";

/**
 * @param {(ip: string) => boolean} isAllowed
 * @returns {import("express").RequestHandler}
 */
export function createAdminAccessGuard(isAllowed) {
  return (req, res, next) => {
    const ip = normalizeIp(req.ip);

    if (ip !== null && isAllowed(ip)) {
      next();
      return;
    }

    res.status(403).json({
      error: { code: "FORBIDDEN", message: "Forbidden" }
    });
  };
}
