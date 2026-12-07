/**
 * A query string as RFC 3986 percent-encoding writes it, for a test that sends
 * the same query to REST and to an MCP resource URI (w31-routine/349).
 *
 * `URLSearchParams` writes form encoding, where a space is `+`. A resource URI
 * reads a `+` as a plus, as RFC 6570 template expansion and the MCP SDK's own
 * `UriTemplate.expand` write it, so a space has to be `%20` there. REST reads
 * `%20` as a space too, so one string carries the same values to both.
 */
export function resourceQuery(params: Record<string, string>): string {
  return Object.entries(params)
    .map(
      ([name, value]) =>
        `${encodeURIComponent(name)}=${encodeURIComponent(value)}`,
    )
    .join("&");
}
