/** "October 17, 2027"; a mail's dates are UTC instants. */
export function longDate(at: Date): string {
  return at.toLocaleDateString("en-US", { dateStyle: "long", timeZone: "UTC" });
}

/** "December 21, 2026 at 14:03 UTC" */
export function longInstant(at: Date): string {
  const hh = String(at.getUTCHours()).padStart(2, "0");
  const mm = String(at.getUTCMinutes()).padStart(2, "0");
  return `${longDate(at)} at ${hh}:${mm} UTC`;
}
