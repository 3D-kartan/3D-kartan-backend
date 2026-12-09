// src/utils/clientIp.js
//
// Finds the address of the visitor for rate limiting and logging.
//
// Behind IIS/ARR the address in X-Forwarded-For can carry a port
// ("203.0.113.7:51234" or "[2001:db8::1]:51234") when ARR is set to include
// the TCP port. The port changes with every connection, so used as it is,
// each connection would count as a new visitor. Express passes the value on
// as it is, so the port is removed here.
import net from "node:net";

/**
 * Removes a trailing port from an IPv4 or bracketed IPv6 address.
 * Anything else is returned unchanged.
 *
 * @param {*} value
 * @returns {string}
 */
export function stripPort(value) {
  if (typeof value !== "string") return "";

  const text = value.trim();

  // [2001:db8::1]:51234 or [2001:db8::1]
  const bracketed = /^\[([^\]]+)\](?::\d{1,5})?$/.exec(text);
  if (bracketed) return bracketed[1];

  // 203.0.113.7:51234
  const ipv4WithPort = /^(\d{1,3}(?:\.\d{1,3}){3}):\d{1,5}$/.exec(text);
  if (ipv4WithPort) return ipv4WithPort[1];

  return text;
}

/**
 * @param {*} value
 * @returns {string|null} A valid IP address without a port, or null.
 */
export function normalizeIp(value) {
  const ip = stripPort(value);

  if (net.isIP(ip) === 0) return null;

  // ::ffff:203.0.113.7 is the same visitor as 203.0.113.7
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(ip);
  if (mapped && net.isIPv4(mapped[1])) return mapped[1];

  return ip;
}

/**
 * The address Express resolved for the request (see the "trust proxy"
 * setting), cleaned from any port. Falls back to the address of the direct
 * connection, and to "unknown" if neither is a valid IP.
 *
 * @param {import("express").Request} req
 * @returns {string}
 */
export function getClientIp(req) {
  return (
    normalizeIp(req.ip) ?? normalizeIp(req.socket?.remoteAddress) ?? "unknown"
  );
}
