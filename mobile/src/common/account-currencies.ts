/**
 * The currencies each account's `open` directive allows (w23-routine/319).
 *
 * Add Budget started a yen travel account's budget in the ledger's USD, and
 * the first word of trouble was the server refusing it at Done: "… is opened
 * for JPY only, so a USD budget … would match no spending". The trial balance
 * it read held nothing for an account with no postings yet, and a `VACHR`
 * account was skipped as a commodity (w21/981). The `open` directive says
 * which currencies the ledger will take, and production serves it as
 * `getLedgerAccountDirectives { currencies }` since 2026-12-09.
 *
 * Free of `@/` imports so the jest-lite runner can require it.
 */

/** Each account whose `open` names currencies, to those currencies in order. */
export type OpenCurrencies = ReadonlyMap<string, readonly string[]>;

/**
 * The read's rows as a map. An account whose `open` names none takes any
 * currency and is left out. Empty before the read lands and when it fails: a
 * server older than the field refuses the document (`isUnsupportedDocumentError`),
 * and the form then starts and checks the currency as it did before it could
 * know.
 *
 * The read lists each `open` newest first, and an account opened again keeps
 * its first open's currencies — the ones the ledger enforces, as the
 * dashboard's account directory keeps them (`useAccountAvailability`). So
 * the last row for an account decides, named or not: a first open naming
 * none takes any currency whatever a reopening names, and leaving the
 * reopening's list in place refused currencies the ledger takes.
 */
export function openCurrenciesOf(
  directives:
    | readonly { account: string; currencies?: readonly string[] | null }[]
    | null
    | undefined,
): OpenCurrencies {
  const allowed = new Map<string, readonly string[]>();
  for (const { account, currencies } of directives ?? []) {
    if (currencies && currencies.length > 0) allowed.set(account, currencies);
    else allowed.delete(account);
  }
  return allowed;
}

/**
 * Whether an account whose `open` allows `allowed` refuses `currency`. One
 * that names none takes any; a blank currency is the form's to settle.
 */
export function refusesCurrency(
  allowed: readonly string[],
  currency: string,
): boolean {
  const code = currency.trim();
  return allowed.length > 0 && code !== "" && !allowed.includes(code);
}
