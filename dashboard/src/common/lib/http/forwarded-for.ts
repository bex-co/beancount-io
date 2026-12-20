/**
 * The visitor's address, for the backend calls the SSR server makes on the
 * visitor's behalf.
 *
 * The backend charges anonymous requests to a per-IP rate-limit budget and
 * takes the IP from the right-most X-Forwarded-For entry (TRUSTED_PROXY_HOPS).
 * The SSR server dials the backend directly, so without this header every
 * anonymous visitor reaches the backend as this server's own address, and all
 * of them share one budget: a single crawler on a public ledger exhausts it
 * for everyone.
 *
 * The incoming value is forwarded unchanged. The SSR server is reachable only
 * through the reverse proxy in front of it, which sets X-Forwarded-For itself.
 * So this server stays transparent and adds no hop of its own, and the backend
 * trusts an SSR call exactly as far as a request the proxy sends it directly.
 * A value that is not a plain list of IP addresses is dropped, not forwarded.
 */

const MAX_FORWARDED_FOR_LENGTH = 512;
const IP_LIST = /^[0-9A-Fa-f:.]+(?:[ \t]*,[ \t]*[0-9A-Fa-f:.]+)*$/;

export function forwardedForHeader(
  value: string | null | undefined,
): Record<string, string> {
  const trimmed = value?.trim() ?? "";
  if (
    trimmed === "" ||
    trimmed.length > MAX_FORWARDED_FOR_LENGTH ||
    !IP_LIST.test(trimmed)
  ) {
    return {};
  }
  return { "x-forwarded-for": trimmed };
}
