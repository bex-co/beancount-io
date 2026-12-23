import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { stockResidual } from "./balance-residual";
import { deriveReportAccounts } from "./beancount-options";
import { closeLocations, datedCloseLocations } from "./block-index";
import type { ClosingPosting } from "./check-closing";
import {
  beancountPluginRuns,
  beancountPluginSteps,
} from "./plugins/collect-plugins";
import { isUnbookedDirective } from "./plugins/provenance";
import { loadedFiles } from "./source-slice";
import { shiftIsoDate } from "./utc-date";

/**
 * The engine's failure of a balance with no source of its own, followed by
 * its note that a plugin made the balance.
 */
const ENGINE =
  /^Balance failed for (\S+): expected (-?[\d.]+) (\S+), got (-?[\d.]+) (\S+)(?:\n|$)/u;

const key = (...parts: string[]) => parts.join("\u0000");

function push<T>(map: Map<string, T[]>, at: string, item: T): void {
  const list = map.get(at);
  if (list === undefined) map.set(at, [item]);
  else list.push(item);
}

/** `check_closing`'s zero balances, as {@link closingBalances} finds them. */
export interface ClosingBalances {
  /** The postings it marked: a zero balance follows the day after each. */
  marked: readonly ClosingPosting[];
  /** The engine's failures of those balances on an account with a close. */
  failed: ReadonlySet<BeancountError>;
}

/**
 * The engine's failures of `check_closing`'s zero balances on an account
 * that has a `close` (w31-routine/367). Stock reports each at `<check_closing>:0`,
 * in no file, and `check_drained`'s on the close line; the engine words both
 * alike and places neither, so each read as `check_drained`'s and went on
 * the close line, a copy of its error there. They are told apart by their
 * figures: a zero balance fails with what the account and its sub-accounts
 * held at the end of the day before it. So each account and currency's
 * balances, the marked postings' and the drained closes', are walked by
 * date, and each that fails takes the first failure left with its figure;
 * two failures with one figure read alike. A failure no marked posting
 * accounts for stays `check_drained`'s. `counts` says whether a transaction
 * counts towards a balance, as the engine's checks count it.
 */
export function closingBalances(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  marked: readonly ClosingPosting[],
  counts: (transaction: DirectiveJson) => boolean,
  files: FileMap,
  entryPoint: string,
): ClosingBalances {
  const failed = new Set<BeancountError>();
  const runs = beancountPluginRuns(files[entryPoint], "check_drained").length;
  if (marked.length === 0 || runs === 0) return { marked, failed };
  const closes = new Map<string, string[]>();
  for (const directive of directives) {
    if (directive.type === "close") {
      push(closes, directive.account, directive.date);
    }
  }
  // Each balance on a closed account: the last day it counts, and whether
  // it is check_closing's. check_drained drains a balance sheet account
  // once per run.
  const { assets, liabilities, equity } = deriveReportAccounts({
    source: files[entryPoint],
    operatingCurrencies: [],
  }).roots;
  const drains = new Set([assets, liabilities, equity]);
  const timeline = new Map<string, { date: string; closing: boolean }[]>();
  for (const { date, account, currency } of marked) {
    const dates = closes.get(account);
    if (dates === undefined) continue;
    const at = key(account, currency);
    if (!timeline.has(at)) {
      const drained = drains.has(account.split(":", 1)[0]!) ? dates : [];
      timeline.set(
        at,
        drained.flatMap((close) =>
          Array.from({ length: runs }, () => ({ date: close, closing: false })),
        ),
      );
    }
    timeline.get(at)!.push({ date, closing: true });
  }
  if (timeline.size === 0) return { marked, failed };
  // A balance checks the account with its sub-accounts.
  const moves = new Map<string, { date: string; number: BigNumber }[]>();
  for (const directive of directives) {
    if (directive.type !== "transaction" || !counts(directive)) continue;
    for (const { account, units } of directive.postings) {
      if (units === undefined) continue;
      const parts = account.split(":");
      for (let depth = parts.length; depth > 0; depth--) {
        const at = key(parts.slice(0, depth).join(":"), units.currency);
        if (timeline.has(at)) {
          push(moves, at, {
            date: directive.date,
            number: new BigNumber(units.number),
          });
        }
      }
    }
  }
  const failures = new Map<string, { error: BeancountError; got: string }[]>();
  for (const error of errors) {
    if (error.code !== "E2001" || error.file) continue;
    const match = ENGINE.exec(error.message);
    if (match === null || !new BigNumber(match[2]!).isZero()) continue;
    const at = key(match[1]!, match[3]!);
    if (timeline.has(at)) push(failures, at, { error, got: match[4]! });
  }
  const byDate = (a: { date: string }, b: { date: string }) =>
    a.date < b.date ? -1 : a.date > b.date ? 1 : 0;
  for (const [at, balances] of timeline) {
    const failing = failures.get(at) ?? [];
    const held = (moves.get(at) ?? []).sort(byDate);
    let sum = new BigNumber(0);
    let counted = 0;
    // Each balance counts the days up to its `date`, as the day after it.
    // Of one day's, whose failures read alike, stock lists check_closing's
    // first: its line is 0.
    balances.sort(
      (a, b) => byDate(a, b) || Number(b.closing) - Number(a.closing),
    );
    for (const { date, closing } of balances) {
      for (; counted < held.length && held[counted]!.date <= date; counted++) {
        sum = sum.plus(held[counted]!.number);
      }
      if (sum.isZero()) continue;
      const found = failing.findIndex(({ got }) => sum.isEqualTo(got));
      if (found === -1) continue;
      const [taken] = failing.splice(found, 1);
      if (closing) failed.add(taken!.error);
    }
  }
  return { marked, failed };
}

/**
 * The stream and errors without `extra`, the zero balances the engine's
 * `check_drained` made after a close `close_tree` drops where stock's makes
 * none (`drainsOfDroppedCloses`): the journal, entry counts and BQL listed a
 * balance check stock does not have, and one the account failed was an
 * error bean-check does not report (w31-routine/311). The engine's failure of each
 * such balance goes with it; `closing`, the failures of check_closing's
 * balances, stay.
 */
export function withoutDroppedCloseDrains(
  directives: readonly DirectiveJson[],
  errors: readonly BeancountError[],
  extra: ReadonlySet<DirectiveJson>,
  closing: ReadonlySet<BeancountError> = new Set(),
): { directives: DirectiveJson[]; errors: BeancountError[] } {
  if (extra.size === 0) {
    return { directives: [...directives], errors: [...errors] };
  }
  // The engine's errors carry no date: one per account and currency removed.
  const failed = new Map<string, number>();
  for (const balance of extra) {
    if (balance.type !== "balance") continue;
    const at = key(balance.account, balance.amount.currency);
    failed.set(at, (failed.get(at) ?? 0) + 1);
  }
  return {
    directives: directives.filter((directive) => !extra.has(directive)),
    errors: errors.filter((error) => {
      if (error.code !== "E2001" || error.file || closing.has(error)) {
        return true;
      }
      const match = ENGINE.exec(error.message);
      if (match === null || !new BigNumber(match[2]!).isZero()) return true;
      const at = key(match[1]!, match[3]!);
      const left = failed.get(at) ?? 0;
      if (left === 0) return true;
      failed.set(at, left - 1);
      return false;
    }),
  };
}

/**
 * The ones of `closes`, an account's in date order, by whose day the account
 * and its sub-accounts still hold `currency`: its zero balance fails there.
 */
function drainedCloses<Close extends { date: string }>(
  directives: readonly DirectiveJson[],
  account: string,
  currency: string,
  closes: readonly Close[],
): Close[] {
  const moves = directives.flatMap((directive) =>
    directive.type === "transaction" && !isUnbookedDirective(directive)
      ? directive.postings
          .filter(
            (posting) =>
              posting.units?.currency === currency &&
              `${posting.account}:`.startsWith(`${account}:`),
          )
          .map(({ units }) => ({ date: directive.date, units: units! }))
      : [],
  );
  return closes.filter(
    ({ date }) =>
      !moves
        .filter((move) => move.date <= date)
        .reduce(
          (sum, { units }) => sum.plus(units.number || 0),
          new BigNumber(0),
        )
        .isZero(),
  );
}

/**
 * Beancount's `check_drained` (or `pedantic`) adds a zero balance the day
 * after each close, for each currency the account used, with the close's
 * metadata, so bean-check reports a closed account that still holds money on
 * its `close` line: "Balance failed for 'Assets:Cash': expected 0 USD !=
 * accumulated 49.75 USD (49.75 too much)". The engine reports its own zero
 * balance with no file or line, in its own words (w31-routine/156). Declared, each of
 * those errors for a closed account takes Beancount's words and the line of
 * the account's written close; of an account closed twice, the close whose day
 * it fails on ({@link drainedCloses}). A close that close_tree made has no line in
 * stock either (`<beancount.plugins.close_tree>:0`), so its error stays
 * unlocated.
 *
 * Beancount adds no zero balance for a currency that a balance written on
 * the close date already checks (w31-routine/158). The engine still checks it, so
 * one of its errors for that account and currency is dropped per close date
 * that has such a balance, and per run: the engine drains again for a
 * second `check_drained`, which skips the currency too.
 *
 * The failures of `check_closing`'s balances stay as the engine reports
 * them, as stock places them nowhere (w31-routine/367, {@link closingBalances}).
 * Its balance on a close date checks that currency only for a run of
 * `check_drained` declared after it, which sees it.
 */
export function reconcileCheckDrainedErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  closing: ClosingBalances = { marked: [], failed: new Set() },
): BeancountError[] {
  if (beancountPluginRuns(files[entryPoint], "check_drained").length === 0) {
    return [...errors];
  }
  const closeDates = new Map<string, Set<string>>();
  for (const directive of directives) {
    if (directive.type !== "close") continue;
    const dates = closeDates.get(directive.account) ?? new Set<string>();
    closeDates.set(directive.account, dates.add(directive.date));
  }
  // The balances on each close date, and how many are check_closing's.
  const onCloseDate = new Map<string, number>();
  for (const directive of directives) {
    if (
      directive.type === "balance" &&
      closeDates.get(directive.account)?.has(directive.date) === true
    ) {
      const at = key(
        directive.account,
        directive.date,
        directive.amount.currency,
      );
      onCloseDate.set(at, (onCloseDate.get(at) ?? 0) + 1);
    }
  }
  const marked = new Map<string, number>();
  for (const { date, account, currency } of closing.marked) {
    const at = key(account, shiftIsoDate(date, 1), currency);
    marked.set(at, (marked.get(at) ?? 0) + 1);
  }
  // Each run skips the currency once, as Beancount keeps them in a set:
  // every run for a written balance; for check_closing's, a run declared
  // after it.
  const steps = beancountPluginSteps(files[entryPoint]).map(({ name }) => name);
  const runs = steps.flatMap((name, step) =>
    name === "beancount.plugins.check_drained" ? [step] : [],
  );
  const closingAt = steps.indexOf("beancount.plugins.check_closing");
  const checked = new Map<string, number>();
  for (const [at, count] of onCloseDate) {
    const closings = marked.get(at) ?? 0;
    const skips =
      count > closings
        ? runs.length
        : runs.filter((step) => step > closingAt).length;
    if (skips > 0) checked.set(at, skips);
  }
  const skipped = (at: string) => {
    const left = checked.get(at) ?? 0;
    if (left > 0) checked.set(at, left - 1);
    return left > 0;
  };
  let closes: ReturnType<typeof closeLocations> | undefined;
  // Where the failures left for an account closed twice go, by currency.
  const failing = new Map<string, Array<{ file: string; line: number }>>();
  let written: ReturnType<typeof datedCloseLocations> | undefined;
  let loaded: ReadonlySet<string> | undefined;
  // A close a later plugin dropped (close_tree's of a parent nothing opened
  // yet) is not in the stream since 0.25; its zero balance is (w6/m14).
  const writtenDates = (account: string) => {
    written ??= datedCloseLocations(files, entryPoint);
    const found = written.get(account);
    return found && new Set(found.map(({ date }) => date));
  };
  return errors.flatMap((error) => {
    if (error.code !== "E2001" || error.file || closing.failed.has(error)) {
      return [error];
    }
    const match = ENGINE.exec(error.message);
    if (match === null) return [error];
    const [
      ,
      account = "",
      expected = "",
      currency = "",
      got = "",
      gotCurrency,
    ] = match;
    const dates = closeDates.get(account) ?? writtenDates(account);
    if (dates === undefined || !new BigNumber(expected).isZero()) {
      return [error];
    }
    // One error per run and close date whose balance checks its currency.
    if ([...dates].some((date) => skipped(key(account, date, currency)))) {
      return [];
    }
    closes ??= closeLocations(files, entryPoint);
    written ??= datedCloseLocations(files, entryPoint);
    loaded ??= new Set(loadedFiles(files, entryPoint));
    const several = (written.get(account) ?? []).filter(({ file }) =>
      loaded!.has(file),
    );
    let at = closes.get(account);
    if (several.length > 1) {
      const balance = key(account, currency);
      if (!failing.has(balance)) {
        failing.set(
          balance,
          drainedCloses(directives, account, currency, several)
            .filter(({ date }) => !checked.has(key(account, date, currency)))
            .flatMap((close) => runs.map(() => close)),
        );
      }
      at = failing.get(balance)!.shift() ?? at;
    }
    return [
      {
        ...error,
        message: `Balance failed for '${account}': expected ${expected} ${currency} != accumulated ${got} ${gotCurrency} (${stockResidual(got, expected)})`,
        file: at?.file ?? null,
        line: at?.line ?? null,
        column: at ? 1 : null,
        end_line: null,
        end_column: null,
      },
    ];
  });
}
