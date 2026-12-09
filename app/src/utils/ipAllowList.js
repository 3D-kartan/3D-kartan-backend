// src/utils/ipAllowList.js
//
// A list of allowed IP addresses and networks, for example
// "203.0.113.7, 10.20.0.0/16, 2001:db8::/32".
import net from "node:net";
import { normalizeIp } from "./clientIp.js";

const familyOf = (ip) => (net.isIPv4(ip) ? "ipv4" : "ipv6");

/**
 * @param {string} text - Comma separated addresses or networks (CIDR).
 * @returns {(ip: *) => boolean} A function that tells if an address is on the
 *   list. It answers false for anything that is not a valid IP address.
 * @throws {Error} If the text is empty or an entry is not valid, so that a typo
 *   stops the server at startup instead of silently allowing or blocking.
 */
export function parseIpAllowList(text) {
  const entries = String(text)
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean);

  if (entries.length === 0) {
    throw new Error("the list has no addresses");
  }

  const list = new net.BlockList();

  for (const entry of entries) {
    const parts = entry.split("/");
    const [address, prefix] = parts;

    // No ports and no host names: only plain addresses.
    const ip = net.isIP(address) === 0 ? null : normalizeIp(address);
    if (parts.length > 2 || ip === null) {
      throw new Error(`"${entry}" is not an IP address or network`);
    }

    const family = familyOf(ip);

    if (prefix === undefined) {
      list.addAddress(ip, family);
      continue;
    }

    // "::ffff:10.0.0.0/104" would have a different meaning than the same
    // network written in IPv4, so mapped addresses are not accepted here.
    const wasMapped = ip !== address;
    const bits = /^\d{1,3}$/.test(prefix) ? Number(prefix) : NaN;

    if (wasMapped || !(bits >= 0 && bits <= (family === "ipv4" ? 32 : 128))) {
      throw new Error(`"${entry}" is not a valid network`);
    }

    list.addSubnet(ip, bits, family);
  }

  return (value) => {
    const ip = normalizeIp(value);
    return ip !== null && list.check(ip, familyOf(ip));
  };
}
