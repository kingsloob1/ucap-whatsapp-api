import type { BunRequest } from "@kingsleyweb/bun-common";
import type { ClientIpConfig } from "./security.interface";

const IPV4 = /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const IPV6 = /^[0-9a-f:]+(%[\w.-]+)?$/i;

/** Whether a header value is a single, well-formed IPv4 or IPv6 address. */
function isIp(value: string): boolean {
  return IPV4.test(value) || (value.includes(":") && IPV6.test(value));
}

/**
 * How many proxies in front of the app to trust, for the server's `trustProxy`:
 * their `X-Forwarded-For` gives `req.ip`, and their `X-Forwarded-Proto` whether
 * the visitor is on HTTPS. A `clientIpHeader` means one is in front.
 */
export function trustedHops(config: ClientIpConfig): number {
  return config.trustedProxies || (config.clientIpHeader ? 1 : 0);
}

/**
 * The client's address, which rate limits and origin blocks are keyed on.
 *
 * - With `clientIpHeader` (e.g. `x-real-ip` on Railway, whose edge overwrites
 *   that header with the connecting client on every request), the header's
 *   value, when it holds one well-formed address. Only set it behind a proxy
 *   that overwrites the header: anywhere else a caller could choose its own.
 * - Otherwise, or when the header is missing or malformed (e.g. a request that
 *   didn't come through the edge), `req.ip`: the address {@link trustedHops}
 *   proxies in from the right of `X-Forwarded-For`, or the socket peer with none.
 */
export function clientIp(req: BunRequest, config: ClientIpConfig): string {
  if (config.clientIpHeader) {
    const raw = req.headers[config.clientIpHeader];
    const value = (Array.isArray(raw) ? raw[0] : raw)?.trim();
    if (value && isIp(value)) return value;
  }
  return req.ip;
}
