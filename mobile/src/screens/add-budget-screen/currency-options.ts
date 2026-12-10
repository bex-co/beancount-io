/**
 * The currencies Add Budget offers: the ones the account's `open` allows first
 * (w23-routine/319), then the ledger's operating currencies, in its order, then
 * every other commodity it knows (and any typed in), sorted, and USD only when
 * it knows none. The current value is always among them: a budget in a
 * non-operating currency opened the picker on the first option, and Done
 * switched it there without a word (w21/121). Only the operating currencies were
 * offered, so a ledger without `operating_currency` budgeted in a blind USD and
 * read $0 spent against its real spending (w21/395). A currency only an `open`
 * names is not among the ledger's commodities, so a yen account's JPY had to be
 * typed under Other (w23-routine/319).
 */
export function budgetCurrencyOptions(
  operating: readonly string[],
  current: string,
  all: readonly string[] = [],
  typed: readonly string[] = [],
  accountAllows: readonly string[] = [],
): string[] {
  const first = [...new Set([...accountAllows, ...operating])];
  const rest = [...new Set([...all, ...typed])]
    .filter((currency) => !first.includes(currency))
    .sort();
  const options = [...first, ...rest];
  const base = options.length > 0 ? options : ["USD"];
  return current && !base.includes(current) ? [...base, current] : base;
}

/**
 * The currency a new budget starts in: the first operating currency, else the
 * first commodity the ledger has, else USD for a ledger that has none yet.
 */
export function defaultBudgetCurrency(
  operating: readonly string[],
  all: readonly string[],
): string {
  return operating[0] ?? all[0] ?? "USD";
}

/**
 * The currency a new budget on an account starts in until one is picked
 * (w23-routine/319). The account's `open` decides first: its only currency, or
 * its first when it leaves out the ledger's default, since the ledger refuses a
 * budget in a currency the account cannot post and a report never converts.
 * Then the one national currency the account holds (w21/946, w21/981), if the
 * `open` allows it. Then the ledger's default. `ledgerDefault` is blank while
 * the ledger's settings load, and so is the result unless the account settles
 * it on its own.
 */
export function budgetStartCurrency(
  accountAllows: readonly string[],
  heldOnly: string | undefined,
  ledgerDefault: string,
): string {
  const [first] = accountAllows;
  if (
    first !== undefined &&
    (accountAllows.length === 1 ||
      (ledgerDefault !== "" && !accountAllows.includes(ledgerDefault)))
  ) {
    return first;
  }
  if (
    heldOnly &&
    (accountAllows.length === 0 || accountAllows.includes(heldOnly))
  ) {
    return heldOnly;
  }
  return ledgerDefault;
}
