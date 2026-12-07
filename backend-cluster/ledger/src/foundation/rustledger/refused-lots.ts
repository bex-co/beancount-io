import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { autoPostingRefusals, mayLeaveGroupUnfilled } from "./auto-postings";
import {
  averageAccounts,
  averageBookingErrors,
  mayBookAverage,
} from "./average-booking";
import {
  bookErrorsNaming,
  unbookedTransactions,
  withoutUnbookedTransactions,
} from "./book-errors";
import {
  costCurrencyRefusals,
  mayLeaveCostCurrencyUnsettled,
} from "./cost-currency";
import { restoreEntrySortOrder } from "./entry-sort-order";
import {
  mayHoldUncostedBesideLots,
  uncostedReductionRefusals,
} from "./uncosted-reductions";

/**
 * A later sale against the lots of a refused transaction (w31-routine/200).
 *
 * The ledger refuses two kinds of transaction that the engine books: a sale
 * from an AVERAGE position (w31-routine/183), and a cost whose currency stock cannot
 * categorize (w31-routine/198). Stock refuses them before they reach an inventory. The
 * engine has already booked them, so a later sale from the same account could
 * take a lot a refused buy added, or miss one a refused sale took. Under LIFO
 * the sale took the refused buy's 20 USD lot where stock takes a 10 USD one;
 * a sale larger than the lots stock holds was booked where stock refuses `Not
 * enough lots to reduce`; under STRICT the refused buy's lot made the engine
 * refuse a sale that stock books.
 *
 * Such a ledger is booked a second time from its source with the refused
 * transactions blanked out, line for line, as BQL reads them (w21/678). Each
 * other transaction takes its postings from that run, and so do the padding
 * and every check except a parse error, all of them on the same files and
 * lines. The refused transactions keep what the engine booked and the errors
 * on their own lines, so the snapshot still lists them and marks them not
 * booked. That run may refuse a transaction the first did not, or stop
 * refusing one it did, so the refusals are read again from the result and
 * the source booked again until they settle.
 */

/** What the engine reports about one ledger. */
interface Booked {
  directives: DirectiveJson[];
  errors: BeancountError[];
  paddingTransactions: DirectiveJson[];
}

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/** Bookings, the first one's included, before the refusals count as settled. */
const MAX_ROUNDS = 4;

/**
 * Whether the ledger may refuse a transaction the engine books: a file names
 * the AVERAGE method, leaves a cost currency to the account's lots, or writes
 * a currency both at cost and without one to an account.
 */
export function mayRefuseBookedLots(
  files: FileMap,
  entryPoint: string,
): boolean {
  return (
    mayBookAverage(files) ||
    mayLeaveCostCurrencyUnsettled(files, entryPoint) ||
    mayHoldUncostedBesideLots(files, entryPoint)
  );
}

/**
 * Whether a refusal could move lots another transaction books against, read
 * cheaply off the booked stream: a file leaves a cost currency to the
 * account's lots (w31-routine/198), an account holds a currency both at cost and
 * without one (w31-routine/203), or one transaction posts at cost both to an AVERAGE
 * account and to another account (w31-routine/183). An AVERAGE sale alone moves only
 * lots the ledger refuses every sale from.
 */
export function mayMoveRefusedLots(
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): boolean {
  if (
    mayLeaveCostCurrencyUnsettled(files, entryPoint) ||
    mayHoldUncostedBesideLots(files, entryPoint)
  ) {
    return true;
  }
  if (!mayBookAverage(files)) return false;
  const average = averageAccounts(directives, files, entryPoint);
  if (average.size === 0) return false;
  return directives.some((directive) => {
    if (directive.type !== "transaction") return false;
    const atCost = directive.postings.filter((posting) => posting.cost != null);
    return (
      atCost.some((posting) => average.has(posting.account)) &&
      atCost.some((posting) => !average.has(posting.account))
    );
  });
}

/**
 * The transactions the ledger refuses although the engine may book them, with
 * the errors that say so: AVERAGE sales (w31-routine/183), transactions with a second
 * auto posting (w31-routine/216), costs of a currency stock cannot categorize
 * (w31-routine/198), and postings at cost that stock reads as a reduction of a
 * position held without a cost (w31-routine/203). `directives` is the booked stream
 * in stock's order.
 */
export function ledgerRefusals(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): { refused: DirectiveJson[]; errors: BeancountError[] } {
  const average = mayBookAverage(files)
    ? averageBookingErrors(directives, files, entryPoint)
    : { errors: [], refused: [] };
  const autos = autoPostingRefusals(directives, errors, files);
  const uncategorized = mayLeaveCostCurrencyUnsettled(files, entryPoint)
    ? costCurrencyRefusals(
        directives,
        errors,
        files,
        entryPoint,
        new Set([
          ...unbookedTransactions(errors, directives),
          ...average.refused,
          ...autos.refused,
        ]),
      )
    : { errors: [], refused: [] };
  const reduced = mayHoldUncostedBesideLots(files, entryPoint)
    ? uncostedReductionRefusals(
        directives,
        errors,
        files,
        entryPoint,
        new Set([
          ...unbookedTransactions(errors, directives),
          ...average.refused,
          ...autos.refused,
          ...uncategorized.refused,
        ]),
      )
    : { errors: [], refused: [] };
  return {
    refused: [
      ...average.refused,
      ...autos.refused,
      ...uncategorized.refused,
      ...reduced.refused,
    ],
    errors: [
      ...average.errors,
      ...autos.errors,
      ...uncategorized.errors,
      ...reduced.errors,
    ],
  };
}

/**
 * Whether a refused transaction moved lots that a later one books against: a
 * transaction in `refused` that the engine booked posts at cost to an account
 * that a later transaction, not refused, posts to at cost too. An AVERAGE
 * account is left out, as the ledger refuses every sale from it anyway.
 * `directives` is the booked stream in stock's order.
 */
export function refusedLotsMove(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  refused: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): boolean {
  if (refused.length === 0) return false;
  // The engine adds nothing of a transaction it failed to book itself.
  const failed = new Set(unbookedTransactions(errors, directives));
  const moving = new Set(refused.filter((directive) => !failed.has(directive)));
  if (moving.size === 0) return false;
  const average = averageAccounts(directives, files, entryPoint);
  const kept = (directive: DirectiveJson) => !refused.includes(directive);
  const moved = new Set<string>();
  for (const directive of directives) {
    if (directive.type !== "transaction") continue;
    const atCost = directive.postings
      .filter(
        (posting) => posting.cost != null && !average.has(posting.account),
      )
      .map((posting) => posting.account);
    if (moving.has(directive)) {
      atCost.forEach((account) => moved.add(account));
    } else if (
      atCost.some((account) => moved.has(account)) &&
      kept(directive)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * `directives` with the prices of `rerun`, the booking without the refused
 * transactions: `implicit_prices` drew none from a refused transaction, and
 * one from a transaction only that booking books, as stock (w31-routine/203). Each
 * price `directives` holds stays where it is; one it lacks goes after the
 * last entry of its day.
 */
function withPricesOf(
  directives: readonly DirectiveJson[],
  rerun: readonly DirectiveJson[],
): DirectiveJson[] {
  const prices = new Map<string, DirectiveJson[]>();
  for (const directive of rerun) {
    const key = priceKey(directive);
    if (key !== undefined)
      prices.set(key, [...(prices.get(key) ?? []), directive]);
  }
  const kept = directives.filter((directive) => {
    const key = priceKey(directive);
    if (key === undefined) return true;
    return prices.get(key)?.shift() !== undefined;
  });
  for (const price of [...prices.values()].flat()) {
    const after = kept.findIndex((directive) => directive.date > price.date);
    kept.splice(after < 0 ? kept.length : after, 0, price);
  }
  return kept;
}

/** A price directive's date, currency and amount; `undefined` for any other. */
function priceKey(directive: DirectiveJson): string | undefined {
  if (directive.type !== "price") return undefined;
  return [
    directive.date,
    directive.currency,
    new BigNumber(directive.amount.number).toFixed(),
    directive.amount.currency,
  ].join("\u0000");
}

/** Whether two parses of one transaction agree on everything but booking. */
function sameEntry(left: Transaction, right: Transaction): boolean {
  const accounts = (transaction: Transaction) =>
    [...new Set(transaction.postings.map(({ account }) => account))]
      .sort()
      .join("\u0000");
  return (
    left.date === right.date &&
    left.flag === right.flag &&
    left.payee === right.payee &&
    left.narration === right.narration &&
    accounts(left) === accounts(right)
  );
}

const LINE_BREAK = /\r?\n/u;

/** The 1-based lines of `files` that `blanked` emptied, per file. */
function blankedLines(
  files: FileMap,
  blanked: FileMap,
): Map<string, Set<number>> {
  const found = new Map<string, Set<number>>();
  for (const [file, text] of Object.entries(blanked)) {
    const before = files[file];
    if (before === undefined || before === text) continue;
    const now = text.split(LINE_BREAK);
    const lines = new Set<number>();
    before.split(LINE_BREAK).forEach((line, index) => {
      if (line !== now[index]) lines.add(index + 1);
    });
    found.set(file, lines);
  }
  return found;
}

/**
 * `raw`, the engine's booking of `files`, with each transaction not in
 * `refused` booked as `rerun` books it, the engine's booking of `blanked`:
 * `files` with the refused transactions blanked out line for line. The
 * padding and every check but a parse error come from `rerun` too. The
 * refused transactions keep `raw`'s postings and the errors on their own
 * lines or naming them. `undefined` when the two runs cannot be matched
 * transaction for transaction, or the blanked source parses worse, and the
 * caller keeps `raw`.
 */
export function rebookWithoutRefused<T extends Booked>(
  raw: T,
  rerun: Booked,
  refused: ReadonlySet<DirectiveJson>,
  files: FileMap,
  blanked: FileMap,
): T | undefined {
  const parseErrors = (booked: Booked) =>
    booked.errors.filter((error) => error.phase === "parse").length;
  if (parseErrors(rerun) > parseErrors(raw)) return undefined;
  const booked = rerun.directives.filter(
    (directive): directive is Transaction => directive.type === "transaction",
  );
  let next = 0;
  const directives: DirectiveJson[] = [];
  for (const directive of raw.directives) {
    if (directive.type !== "transaction" || refused.has(directive)) {
      directives.push(directive);
      continue;
    }
    const match = booked[next];
    next += 1;
    if (match === undefined || !sameEntry(directive, match)) return undefined;
    directives.push({ ...directive, postings: match.postings });
  }
  if (next !== booked.length) return undefined;

  const lines = blankedLines(files, blanked);
  const named = new Set(bookErrorsNaming(raw.errors, refused));
  const onRefused = (error: BeancountError) =>
    named.has(error) ||
    (error.file != null &&
      typeof error.line === "number" &&
      lines.get(error.file)?.has(error.line) === true);
  return {
    ...raw,
    directives,
    errors: [
      ...raw.errors.filter(
        (error) => error.phase === "parse" || onRefused(error),
      ),
      ...rerun.errors.filter((error) => error.phase !== "parse"),
    ],
    paddingTransactions: rerun.paddingTransactions,
  };
}

const sameSet = (left: ReadonlySet<number>, right: ReadonlySet<number>) =>
  left.size === right.size && [...left].every((value) => right.has(value));

/**
 * `raw`, the engine's booking of `files`, booked again by `book` without the
 * transactions the ledger refuses, when one of them moved lots a later
 * transaction books against; `undefined` when none did, or the runs cannot be
 * matched, and the caller keeps `raw`. The refusals are read again from each
 * result, and the source booked again without them, until they settle.
 */
export async function bookedWithoutRefusedLots<T extends Booked>(
  raw: T,
  files: FileMap,
  entryPoint: string,
  book: (files: FileMap) => Promise<Booked>,
): Promise<T | undefined> {
  if (
    !mayMoveRefusedLots(raw.directives, files, entryPoint) &&
    !mayLeaveGroupUnfilled(raw.errors, files)
  ) {
    return undefined;
  }
  let current = raw;
  let rerun: Booked | undefined;
  let blanked: ReadonlySet<number> = new Set();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const ordered = restoreEntrySortOrder(
      current.directives,
      files,
      entryPoint,
    );
    const found = ledgerRefusals(ordered, current.errors, files, entryPoint);
    if (
      round === 0 &&
      !refusedLotsMove(
        ordered,
        current.errors,
        found.refused,
        files,
        entryPoint,
      )
    ) {
      return undefined;
    }
    const position = new Map(
      current.directives.map((directive, index) => [directive, index]),
    );
    const refused = new Set(
      found.refused.map((directive) => position.get(directive)!),
    );
    if (sameSet(refused, blanked)) break;
    const without = withoutUnbookedTransactions(
      files,
      found.errors,
      entryPoint,
    );
    if (without === undefined) break;
    const booked = await book(without);
    const merged = rebookWithoutRefused(
      raw,
      booked,
      new Set([...refused].map((index) => raw.directives[index]!)),
      files,
      without,
    );
    if (merged === undefined) break;
    current = merged;
    rerun = booked;
    blanked = refused;
  }
  if (current === raw || rerun === undefined) return undefined;
  // Last: each round reads the refusals by their place in `raw`.
  return {
    ...current,
    directives: withPricesOf(current.directives, rerun.directives),
  };
}
