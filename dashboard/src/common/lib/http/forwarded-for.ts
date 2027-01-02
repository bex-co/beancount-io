/**
 * The visitor's address, for the backend calls the SSR server makes on the
 * visitor's behalf and for this server's own per-address budget (`/auth/csp-report`).
 *
 * The backend charges anonymous requests to a per-IP rate-limit budget and
 * takes the IP from the right-most X-Forwarded-For entry (TRUSTED_PROXY_HOPS).
 * The SSR server dials the backend directly, so without this header every
 * anonymous visitor reaches the backend as this server's own address, and all
 * of them share one budget: a single crawler on a public ledger exhausts it
 * for everyone.
 *
 * The SSR server is reachable only through the reverse proxy in front of it,
 * which sets X-Forwarded-For or appends to the one it was sent. So this server
 * stays transparent and adds no hop of its own, and the backend trusts an SSR
 * call exactly as far as a request the proxy sends it directly.
 *
 * Only the right end of the list is the proxy's, so the list is read from
 * there: a plain list of IP addresses is forwarded unchanged, and one that is
 * malformed or too long keeps its right-most addresses.
 */

const MAX_FORWARDED_FOR_LENGTH = 512;
const ADDRESS_ENTRY = /^[ \t]*[0-9A-Fa-f:.]{1,45}[ \t]*$/;

/** The longest right-hand run of addresses that fits, as written, or "". */
function addressRun(value: string | null | undefined): string {
  let run = "";
  for (const entry of (value ?? "").trim().split(",").reverse()) {
    const longer = run === "" ? entry : `${entry},${run}`;
    if (
      !ADDRESS_ENTRY.test(entry) ||
      longer.trimStart().length > MAX_FORWARDED_FOR_LENGTH
    ) {
      break;
    }
    run = longer;
  }
  return run.trim();
}

/** The header to send the backend, or none when no address is known. */
export function forwardedForHeader(
  value: string | null | undefined,
): Record<string, string> {
  const run = addressRun(value);
  return run === "" ? {} : { "x-forwarded-for": run };
}

/** The right-most address, the one the reverse proxy itself saw. */
export function nearestForwardedAddress(
  value: string | null | undefined,
): string | undefined {
  return addressRun(value).split(",").at(-1)?.trim() || undefined;
}
