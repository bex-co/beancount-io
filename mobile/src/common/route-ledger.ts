/**
 * Binding a pushed detail route to the ledger it was opened for.
 *
 * An app link selects its ledger and opens its page as the *current* history
 * entry, so detail entries opened for the previous ledger stay alive behind it.
 * A native Back revives one of them, and a screen that reads its subject
 * (account, entry hash, payee, commit SHA) from the route but its ledger from
 * the ambient selection would then show — or query — the old subject under the
 * new ledger.
 *
 * So every in-app push of a ledger-scoped detail route carries a `ledger`
 * param, and the screen resolves it here before mounting anything that reads
 * or writes. A mismatch renders an unavailable state and issues no request. A
 * page whose own link is still being checked is not one yet: `LedgerGuard`
 * keeps it loading (`common/opening-ledger`).
 */
export type RouteLedgerBinding =
  | { status: "ready"; ledgerId: string }
  /** The route belongs to a ledger that is no longer selected. */
  | { status: "mismatch"; routeLedgerId: string; selectedLedgerId: string };

/** First value of an expo-router search param (repeated params arrive as arrays). */
export const firstRouteParam = (value?: string | string[]): string => {
  if (Array.isArray(value)) {
    return typeof value[0] === "string" ? value[0] : "";
  }
  return typeof value === "string" ? value : "";
};

/**
 * Whether two ids name one ledger. The server ignores the case of the owner
 * (w21/131), so a link may spell it another way; ledger names are lowercase.
 */
export function isSameLedger(a: string, b: string): boolean {
  const canonical = (id: string) =>
    id.replace(/^[^/]*/, (owner) => owner.toLowerCase());
  return canonical(a) === canonical(b);
}

/**
 * Resolve a route's `ledger` param against the selected ledger.
 *
 * A missing param is treated as "this ledger": links written before the param
 * existed (and hand-typed deep links) still work, and the in-app navigations
 * that can actually be revived across a ledger switch all pass it.
 */
export function bindRouteLedger(
  routeLedger: string | string[] | undefined,
  selectedLedgerId: string,
): RouteLedgerBinding {
  const routeLedgerId = firstRouteParam(routeLedger);
  if (routeLedgerId && !isSameLedger(routeLedgerId, selectedLedgerId)) {
    return { status: "mismatch", routeLedgerId, selectedLedgerId };
  }
  return { status: "ready", ledgerId: selectedLedgerId };
}

/**
 * A route's params with each repeated one reduced to its first value.
 * expo-router returns `string[]` for a key that appears twice
 * (`?path=a&path=b`), and screens typed their params as `string` and called
 * string methods on them: a hard crash from a link (w21/198). Absent params
 * stay absent.
 */
export function firstParams<T extends Record<string, string | undefined>>(
  params: Record<string, string | string[] | undefined>,
): T {
  const out: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    out[key] = Array.isArray(value)
      ? typeof value[0] === "string"
        ? value[0]
        : undefined
      : value;
  }
  return out as T;
}
