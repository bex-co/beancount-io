import { isIPv4, isIPv6 } from "node:net";
import type Koa from "koa";

/**
 * Make `ctx.ip` the address the nearest of `hops` trusted proxies appended to
 * `X-Forwarded-For`, never an entry the client wrote itself (w0/m7). Koa keeps
 * only the right-most `maxIpsCount` entries; with no proxy trusted it ignores
 * the header and reports the socket address. Every rate limiter keys on this
 * value, through {@link rateLimitAddress}: REST through `ctx.ip`, GraphQL
 * through `IContext.clientIp`.
 */
export function trustProxyHops(app: Koa, hops: number): void {
  app.proxy = hops > 0;
  app.maxIpsCount = hops;
}

/** What every limiter keys on when no address is known. */
export const UNKNOWN_CLIENT_ADDRESS = "unknown";

/** `ctx.ip` under {@link trustProxyHops}, or {@link UNKNOWN_CLIENT_ADDRESS}. */
export function clientAddress(ctx: { ip?: string }): string {
  return ctx.ip || UNKNOWN_CLIENT_ADDRESS;
}

/**
 * The source a per-IP limit charges for an address. IPv4 is the address
 * itself, and so is an IPv4-mapped IPv6 address (`::ffff:192.0.2.1`), which is
 * how a dual-stack socket reports an IPv4 peer. Any other IPv6 address is
 * grouped by its /64, the smallest network a site is normally assigned,
 * spelled one way whichever way the address was written. Anything that is not
 * an address, such as {@link UNKNOWN_CLIENT_ADDRESS}, is returned unchanged.
 */
export function rateLimitAddress(address: string): string {
  if (!isIPv6(address)) return address;
  const groups = ipv6Groups(address);
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff)
    return [groups[6] >> 8, groups[6] & 0xff, groups[7] >> 8, groups[7] & 0xff]
      .map(String)
      .join(".");
  const network = groups.slice(0, 4).map((group) => group.toString(16));
  return `${network.join(":")}::/64`;
}

/** The eight 16-bit groups of an address `isIPv6` accepts. */
function ipv6Groups(address: string): number[] {
  // A zone index names one of our own interfaces, not part of the peer.
  let text = address.split("%")[0];
  const lastColon = text.lastIndexOf(":");
  const dotted = text.slice(lastColon + 1);
  if (isIPv4(dotted)) {
    const [a, b, c, d] = dotted.split(".").map(Number);
    const high = ((a << 8) | b).toString(16);
    const low = ((c << 8) | d).toString(16);
    text = `${text.slice(0, lastColon + 1)}${high}:${low}`;
  }
  const [head, tail] = text.split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const zeros = Array<string>(8 - left.length - right.length).fill("0");
  return [...left, ...zeros, ...right].map((group) => parseInt(group, 16));
}
