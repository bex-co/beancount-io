import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { entryLocator } from "./block-index";
import {
  bookErrorEntryKey,
  reducedAccount,
  transactionEntryKey,
} from "./book-errors";
import { scanDirectives } from "./plugins/collect-plugins";
import { BOOKING_METHODS } from "./stock-booking-methods";

const AVERAGE = "AVERAGE";
/** `"AVERAGE"` as a Beancount string literal with any non-control escape (`\A`, `\V`, …). */
const ESCAPED_AVERAGE = /"\\?A\\?V\\?E\\?R\\?A\\?G\\?E"/u;
const MESSAGE = "AVERAGE method is not supported";
/**
 * A posting line's account, number and commodity, after its flag if it has
 * one: `! Assets:…`, `!Assets:…` or `M Assets:…`. The flag was read as the
 * account, so a flagged sale lost its file and line (w21/733).
 */
const POSTING =
  /^\s+(?:[*!&#?%]\s*|[PSTCURM]\s+)?(\S+)\s+(-?\d[\d,]*(?:\.\d+)?)\s+(\S+)/u;

type Units = { number: string; currency: string };

/**
 * Where each refused sale is written: the first unclaimed dated block, in
 * include order, holding a posting of those units to that account. Located by
 * its date and narration afterwards, a sale went without a file or line when
 * another entry that day shared its narration, or when it had no strings, so
 * its notification could not be opened (w21/721).
 */
function saleLocator(files: FileMap, entryPoint: string) {
  const locate = entryLocator(files, entryPoint);
  const holds = (line: string, account: string, units: Units) => {
    const posting = POSTING.exec(line);
    return (
      posting !== null &&
      posting[1] === account &&
      posting[3] === units.currency &&
      Number(posting[2]!.replace(/,/gu, "")) === Number(units.number)
    );
  };
  return (date: string, account: string, units: Units) =>
    locate(date, (line) => holds(line, account, units));
}

/**
 * Beancount 3 has no AVERAGE booking: a sale from a position booked that way
 * fails with "AVERAGE method is not supported" and is not booked. rustledger
 * books it at the average cost, so a ledger bean-check refuses read as clean
 * here, with gains Beancount would not compute (w21/708). The CLI already
 * refuses to open an AVERAGE account (w5/162, w5/764); the hosted ledger
 * reports the error Beancount does, on each transaction that reduces such a
 * position.
 *
 * Each error is placed on the sale's own first line, with Beancount's words. A
 * sale whose posting cannot be read off the source (units written as an
 * expression) takes the engine's own booking-error form instead (`BOOK`, no
 * file, the entry's date and narration at the end), which `locateBookErrors`
 * puts on the transaction's line where it can.
 *
 * Beancount leaves the refused sale out of its booked entries, so no balance
 * counts it. The sales come back with their errors, for the snapshot to mark
 * them not booked as it marks the engine's own failures (w31-routine/183).
 *
 * Stock stops at that error: it tries no other sale of the group, so a sale
 * that is also larger than the position, or an `AVERAGE` sale a later posting
 * of the account repeats, has that error alone. The engine refuses the same
 * sale in its own words (`Not enough units in Assets:Avg: …`), and both were
 * listed (w31-routine/202). `superseded` holds those of `engineErrors` that name the
 * sale's account on a refused transaction, for the caller to drop. A
 * transaction that shares its date and narration with one not refused keeps
 * them, as the error could be the other's.
 *
 * `directives` is the booked stream in date order; `files[entryPoint]` holds
 * the ledger's options, `booking_method` among them.
 */
export function averageBookingErrors(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  engineErrors: readonly BeancountError[] = [],
): {
  errors: BeancountError[];
  refused: DirectiveJson[];
  superseded: Set<BeancountError>;
} {
  const average = averageAccounts(directives, files, entryPoint);
  if (average.size === 0) {
    return { errors: [], refused: [], superseded: new Set() };
  }

  // Units held at cost, per account and commodity, as booked so far.
  const held = new Map<string, number>();
  const locate = saleLocator(files, entryPoint);
  const errors: BeancountError[] = [];
  const refused: DirectiveJson[] = [];
  // The accounts each refused sale names, by its date and narration.
  const sold = new Map<string, { accounts: Set<string>; refused: number }>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    let sale: { account: string; units: Units } | null = null;
    const after = new Map<string, number>();
    for (const posting of directive.postings) {
      if (!posting.cost || !average.has(posting.account) || !posting.units) {
        continue;
      }
      const key = `${posting.account}\u0000${posting.units.currency}`;
      const units = Number(posting.units.number);
      const before = after.get(key) ?? held.get(key) ?? 0;
      if (before * units < 0) {
        sale ??= { account: posting.account, units: posting.units };
      }
      after.set(key, before + units);
    }
    // A refused sale holds nothing afterwards, as Beancount does not book it:
    // counted, a buy after a sale larger than the position was refused too
    // (w31-routine/195).
    if (sale === null) {
      after.forEach((units, key) => held.set(key, units));
      continue;
    }
    refused.push(directive);
    const key = transactionEntryKey(directive);
    const named = sold.get(key) ?? { accounts: new Set(), refused: 0 };
    named.accounts.add(sale.account);
    named.refused += 1;
    sold.set(key, named);
    const at = locate(directive.date, sale.account, sale.units);
    errors.push({
      message: at
        ? MESSAGE
        : `${MESSAGE} (${directive.date}, ${JSON.stringify(directive.narration ?? "")})`,
      code: "BOOK",
      phase: "validate",
      hint: null,
      file: at?.file ?? null,
      line: at?.line ?? null,
      column: at ? 1 : null,
      end_line: null,
      end_column: null,
      severity: "error",
    });
  }
  return {
    errors,
    refused,
    superseded: supersededBySale(engineErrors, directives, sold),
  };
}

/**
 * The engine's errors for a reduction that name the account of a sale refused
 * for AVERAGE, on that transaction ({@link averageBookingErrors}): those whose
 * date and narration only refused transactions share.
 */
function supersededBySale(
  engineErrors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  sold: ReadonlyMap<string, { accounts: Set<string>; refused: number }>,
): Set<BeancountError> {
  const superseded = new Set<BeancountError>();
  const named = engineErrors.filter((error) => {
    const key = bookErrorEntryKey(error);
    return key !== undefined && sold.has(key);
  });
  if (named.length === 0) return superseded;
  const sharing = new Map<string, number>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const key = transactionEntryKey(directive);
    if (sold.has(key)) sharing.set(key, (sharing.get(key) ?? 0) + 1);
  }
  for (const error of named) {
    const key = bookErrorEntryKey(error)!;
    const sale = sold.get(key)!;
    const account = reducedAccount(error);
    // Every transaction the error could name is a refused sale.
    if (
      account !== undefined &&
      sale.accounts.has(account) &&
      sharing.get(key) === sale.refused
    ) {
      superseded.add(error);
    }
  }
  return superseded;
}

/**
 * The ledger's `booking_method` option, or `undefined` when it sets none. The
 * last one wins, as the engine says when an option is set twice; the first
 * was read, so AVERAGE then FIFO raised a false error (w21/722). A value that
 * is no `Booking` name sets nothing, as in stock: AVERAGE then BOGUS is still
 * AVERAGE (w31-routine/246). Reads through {@link scanDirectives} so optional
 * whitespace, indentation, string escapes, BOMs, and string/stray-quote state
 * match stock Beancount (w31-routine/557).
 */
export function defaultBookingMethod(
  files: FileMap,
  entryPoint: string,
): string | undefined {
  const source = files[entryPoint];
  if (source === undefined || !source.includes("option")) return undefined;
  return scanDirectives(source)
    .options.filter(
      (option) =>
        option.name === "booking_method" && BOOKING_METHODS.has(option.value),
    )
    .at(-1)?.value;
}

/** The accounts opened with the AVERAGE method, or left to it by default. */
export function averageAccounts(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): Set<string> {
  const byDefault = defaultBookingMethod(files, entryPoint) === AVERAGE;
  const average = new Set<string>();
  for (const directive of directives) {
    if (directive.type !== "open") continue;
    if ((directive.booking ?? (byDefault ? AVERAGE : "")) === AVERAGE) {
      average.add(directive.account);
    }
  }
  return average;
}

/**
 * Whether any file names the AVERAGE method (including with Beancount string
 * escapes such as `"AVER\AGE"`, w31-routine/557), which
 * {@link averageBookingErrors} needs the booked stream to act on. A ledger
 * that never writes it is spared reading every directive out of the engine.
 */
export function mayBookAverage(files: FileMap): boolean {
  return Object.values(files).some(
    (text) =>
      text.includes(AVERAGE) ||
      (text.includes("\\") && ESCAPED_AVERAGE.test(text)),
  );
}
