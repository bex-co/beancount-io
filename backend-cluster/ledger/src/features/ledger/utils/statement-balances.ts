import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  deriveReportAccounts,
  getDirectiveSourceLocation,
  isGeneratedDirective,
  isUnbookedDirective,
  parseLedgerFiles,
  shiftIsoDate,
  type LedgerSnapshot,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";
import {
  impliedDecimals,
  scanToleranceMultiplier,
} from "@/foundation/rustledger/tolerance-options";
import { legsOf, rootOf, sumOf, type Leg, type Transaction } from "./lot-legs";
import {
  notHad,
  parsePlaced,
  startsIn,
  type EntryError,
  type LedgerFiles,
  type ReplacedEntries,
} from "./written-entries";

/**
 * A statement's closing balance, asserted on its own day or without its sign
 * (w31-routine/802).
 *
 * Beancount checks a balance at the start of its day, and holds what is owed
 * as a negative number. A statement gives the balance at the end of its last
 * day, and prints what is owed as a positive one. Asserted as printed, both
 * fail, and the message says by how much. With a `pad` both hold: it puts in
 * what is missing, so the day's own postings count twice, or a card's debt
 * becomes an asset. `bea` refuses such a balance (`misstated_balances` in its
 * `adding.py`), and so do the entry writes here: it is a new error, which
 * `allowInvalid` records. Where no pad serves it, the balance fails as before,
 * and its error's `hint` gives the same reason.
 *
 * `bea` only warns of a positive figure on a liability that owes another
 * amount. Here it is an error too, as a write has nowhere to put a warning.
 */

/** A pad makes the balance of a day's end hold at its start. */
export const CLOSING_DAY_CODE = "CLOSING_DAY_BALANCE";
/** A pad makes an amount owed hold without its sign. */
export const UNSIGNED_CODE = "UNSIGNED_BALANCE";

type Balance = Extract<DirectiveJson, { type: "balance" }>;

/** A posting, and the entry that it is of. */
interface Posted {
  entry: Transaction;
  leg: Leg;
}

/** A balance, and what its account holds on that day without a pad for it. */
interface Asserted {
  balance: Balance;
  /** Its figure. */
  number: BigNumber;
  tolerance: BigNumber;
  /** At the start of the day, where Beancount checks it. */
  held: BigNumber;
  /** At the end of the day. */
  closing: BigNumber;
  /** The postings of the day, which are the difference. */
  ofDay: Posted[];
}

/** A balance with a slip in it, and how to assert what its figure says. */
interface Slip extends Asserted {
  code: typeof CLOSING_DAY_CODE | typeof UNSIGNED_CODE;
  /** The day and the figure to send. */
  send: { date: string; number: string };
  /** What a pad still has to put in then. */
  left: BigNumber;
}

/** A pad, and what it puts in for the balances that come next. */
interface Padding {
  pad: Extract<DirectiveJson, { type: "pad" }>;
  /** What it puts in, by currency, until the balance that it is for. */
  waiting: Map<string, BigNumber>;
  /** Whether it has something to put in once the slips are corrected. */
  isNeeded: boolean;
}

const isPadding = (entry: Transaction) =>
  entry.flag === "P" && isGeneratedDirective(entry);

const placeOf = (directive: DirectiveJson): string => {
  const at = getDirectiveSourceLocation(directive);
  return at ? `${at.filename}:${at.lineno}` : "";
};

/** Whether an account is `parent` or under it, as a balance of `parent` counts. */
const isIn = (parent: string, account: string) =>
  `${account}:`.startsWith(`${parent}:`);

/** The engine's codes of a balance that fails, and of one past its tolerance. */
const FAILED_CODES = new Set(["E2001", "E2002"]);

/** What accounts hold in a walk over a ledger, their subaccounts included. */
class Totals {
  private readonly held: Map<string, Map<string, BigNumber>>;

  constructor(accounts: readonly string[]) {
    this.held = new Map(accounts.map((account) => [account, new Map()]));
  }

  of(account: string, currency: string): BigNumber {
    return this.held.get(account)?.get(currency) ?? new BigNumber(0);
  }

  add(legs: readonly Pick<Leg, "account" | "currency" | "units">[]): void {
    for (const { account, currency, units } of legs) {
      for (
        let name = account;
        name !== "";
        name = name.slice(0, Math.max(name.lastIndexOf(":"), 0))
      ) {
        const held = this.held.get(name);
        held?.set(
          currency,
          (held.get(currency) ?? new BigNumber(0)).plus(units),
        );
      }
    }
  }
}

/**
 * The slip in an asserted figure, or undefined where it has none that the
 * books show.
 *
 * A figure that the account reaches by the end of the day is the day's closing
 * balance. One that is positive where a liability owes is an amount owed with
 * its sign left off, whatever the amount. Income and equity accounts have no
 * statement, and are left alone.
 */
function slipOf(
  asserted: Asserted,
  roots: ReturnType<typeof deriveReportAccounts>["roots"],
): Slip | undefined {
  const { balance, number, tolerance, held, closing } = asserted;
  const { account, amount, date } = balance;
  const root = rootOf(account);
  const isAt = (figure: BigNumber) => number.minus(figure).abs().lte(tolerance);
  if (isAt(held) || root === roots.income || root === roots.equity) {
    return undefined;
  }
  const owes = (figure: BigNumber) =>
    root === roots.liabilities && number.gt(0) && figure.lt(0);
  const unsigned = (on: string, left = new BigNumber(0)): Slip => ({
    ...asserted,
    code: UNSIGNED_CODE,
    send: { date: on, number: `-${amount.number}` },
    left,
  });
  const nextDay = shiftIsoDate(date, 1);

  if (owes(held) && isAt(held.negated())) return unsigned(date);
  if (isAt(closing)) {
    return {
      ...asserted,
      code: CLOSING_DAY_CODE,
      send: { date: nextDay, number: amount.number },
      left: new BigNumber(0),
    };
  }
  if (owes(closing) && isAt(closing.negated())) return unsigned(nextDay);
  if (owes(held)) return unsigned(date, number.negated().minus(held));
  return undefined;
}

/** At most this many postings of a day are named in one message. */
const POSTINGS_NAMED = 3;

/** A figure with the decimals that the balance is written with, or its own. */
const figureIn =
  ({ amount }: Balance) =>
  (figure: BigNumber): string => {
    const places = Math.max(
      impliedDecimals(amount.number),
      figure.decimalPlaces() ?? 0,
    );
    return `${figure.toFixed(places)} ${amount.currency}`;
  };

/** What the books say against the figure. */
function reasonOf(slip: Slip): string {
  const { balance, held, closing, ofDay, code, send } = slip;
  const { account, date } = balance;
  const inWords = figureIn(balance);
  const signRule = "an amount owed is negative in Beancount";
  if (send.date === date) {
    return `${account} holds ${inWords(held)} at the start of ${date}, and ${signRule}`;
  }
  const named = ofDay.slice(0, POSTINGS_NAMED).map(({ entry, leg }) => {
    const title = entry.payee || entry.narration;
    const where = leg.account === account ? "" : ` in ${leg.account}`;
    return `${inWords(leg.units)}${where}${title ? ` "${title}"` : ""}`;
  });
  const more = ofDay.length - named.length;
  const postings = [...named, ...(more > 0 ? [`${more} more`] : [])].join(", ");
  const rules = [
    "a balance is checked at the start of its day",
    ...(code === UNSIGNED_CODE ? [signRule] : []),
  ].join(", and ");
  return `${account} holds ${inWords(held)} at the start of ${date} and ${inWords(closing)} at its end, after that day's own postings (${postings}), but ${rules}`;
}

/** The balance to send, and what becomes of the pad, where there is one. */
function adviceOf(
  slip: Slip,
  padding?: Pick<Padding, "isNeeded"> & { isOfWrite: boolean },
): string {
  const { balance, number, code, send, left, ofDay } = slip;
  const { account, amount, tolerance } = balance;
  const inWords = figureIn(balance);
  const within = tolerance ? ` ~ ${tolerance}` : "";
  const form = `\`${send.date} balance ${account} ${send.number}${within} ${amount.currency}\``;
  const isNextDay = send.date !== balance.date;
  const what = isNextDay
    ? `For a closing balance, use the next day's date${code === UNSIGNED_CODE ? " and the negative amount" : ""}`
    : `For ${inWords(number)} owed, use the negative amount`;
  const parts = [`${what}: ${form}`];
  if (!left.isZero()) {
    parts.push(
      padding
        ? `That leaves the pad ${inWords(left)} to put in, so look for what the books miss first`
        : `The books are then still ${inWords(left.abs())} off, so look for what they miss`,
    );
    if (ofDay.length > 0) {
      parts.push(
        `If it is the balance at the end of ${balance.date}, date it ${shiftIsoDate(balance.date, 1)}`,
      );
    }
  } else if (!padding) {
    parts.push("It needs no pad");
  } else if (!padding.isNeeded) {
    parts.push(
      `Nothing is left to pad then, so ${padding.isOfWrite ? "leave out the pad" : "delete that pad"}`,
    );
  }
  if (code === UNSIGNED_CODE) {
    parts.push(
      "If the account really is in credit, record what put it there first",
    );
  }
  return parts.join(". ");
}

/** What a pad does to make the figure hold. */
function effectOf(slip: Slip, { pad }: Padding): string {
  const { balance, number, held, code } = slip;
  const inWords = figureIn(balance);
  const effect =
    code === CLOSING_DAY_CODE
      ? "count that day twice"
      : `make the debt an asset of ${inWords(number)}`;
  return `The pad of ${pad.date} from ${pad.source_account} would put in ${inWords(number.minus(held))} and ${effect}`;
}

/** What one pass over a ledger's balances found. */
interface Reading {
  found: EntryError[];
  /** What to say of a balance that fails, by its place. */
  hints: Map<string, string>;
}

/**
 * Walk a ledger's entries as Beancount pads and checks them, and report the
 * balances that are `written` with a slip that a pad hides.
 *
 * A balance is read without what its pad puts in. A slip that is found takes
 * that out of the books for the balances below it too, which otherwise read
 * the slip's amount as their own. Left alone is one whose pad the ledger's own
 * next balance needs: there the gap is real.
 */
function readBalances(
  { directives, errors }: LedgerSnapshot,
  { files, entryPoint }: LedgerFiles,
  isWritten: (directive: DirectiveJson) => boolean,
): Reading {
  const balances = directives.filter((entry) => entry.type === "balance");
  const written = new Set<DirectiveJson>(
    balances.filter((one) => !isGeneratedDirective(one) && isWritten(one)),
  );
  const hints: Reading["hints"] = new Map();
  if (written.size === 0) return { found: [], hints };

  const source = files[entryPoint];
  const { roots } = deriveReportAccounts({ source, operatingCurrencies: [] });
  const multiplier = scanToleranceMultiplier([source ?? ""]);
  const failed = new Set(
    errors
      .filter(({ code }) => FAILED_CODES.has(code ?? ""))
      .map(({ file, line }) => `${file}:${line}`),
  );
  const transactions = directives.filter(
    (entry) => entry.type === "transaction" && !isUnbookedDirective(entry),
  ) as Transaction[];
  const byDay = Map.groupBy(transactions, ({ date }) => date);
  const totals = new Totals(balances.map(({ account }) => account));
  const paddings = new Map<string, Padding>();
  const slips: { slip: Slip; padding: Padding }[] = [];

  const read = (balance: Balance): Asserted => {
    const { account, amount, date } = balance;
    const places = impliedDecimals(amount.number);
    const held = totals.of(account, amount.currency);
    const ofDay = (byDay.get(date) ?? [])
      // A pad of this day is for the account's next balance.
      .filter((one) => !isPadding(one) || one.postings[0]?.account !== account)
      .flatMap((entry) => legsOf(entry).map((leg) => ({ entry, leg })))
      .filter(
        ({ leg }) =>
          leg.currency === amount.currency && isIn(account, leg.account),
      );
    return {
      balance,
      number: new BigNumber(amount.number),
      tolerance: balance.tolerance
        ? new BigNumber(balance.tolerance)
        : places > 0
          ? multiplier.times(2).shiftedBy(-places)
          : new BigNumber(0),
      held,
      closing: held.plus(sumOf(ofDay.map(({ leg }) => leg.units))),
      ofDay,
    };
  };

  /** Put `units` into the account of a pad, from its source. */
  const insert = ({ pad }: Padding, currency: string, units: BigNumber) =>
    totals.add([
      { account: pad.account, currency, units },
      { account: pad.source_account, currency, units: units.negated() },
    ]);

  /** Whether the ledger's own next balance holds only with what the pad puts in. */
  const isNeededBelow = (balance: Balance): boolean => {
    const next = directives
      .slice(directives.indexOf(balance) + 1)
      .find(
        (entry) =>
          (entry.type === "pad" && entry.account === balance.account) ||
          (entry.type === "balance" &&
            entry.account === balance.account &&
            entry.amount.currency === balance.amount.currency &&
            !written.has(entry)),
      );
    return next?.type === "balance" && !failed.has(placeOf(next));
  };

  for (const entry of directives) {
    if (entry.type === "pad") {
      paddings.set(entry.account, {
        pad: entry,
        waiting: new Map(),
        isNeeded: false,
      });
    }
    if (entry.type === "transaction" && !isUnbookedDirective(entry)) {
      const legs = legsOf(entry);
      totals.add(legs);
      const [to] = legs;
      if (to && isPadding(entry)) {
        paddings.get(to.account)?.waiting.set(to.currency, to.units);
      }
    }
    if (entry.type !== "balance") continue;

    const { account, amount } = entry;
    const { currency } = amount;
    const padding = paddings.get(account);
    const inserted = padding?.waiting.get(currency);
    if (padding && inserted) {
      padding.waiting.delete(currency);
      insert(padding, currency, inserted.negated());
    }
    const asserted = read(entry);
    const gap = asserted.number.minus(asserted.held);
    const slip = written.has(entry) ? slipOf(asserted, roots) : undefined;
    if (padding && inserted) {
      if (slip && !isNeededBelow(entry)) {
        slips.push({ slip, padding });
        padding.isNeeded ||= !slip.left.isZero();
        continue;
      }
      // Sized anew, as a slip above has left the books.
      insert(padding, currency, gap);
      padding.isNeeded = true;
    } else if (failed.has(placeOf(entry))) {
      const moved = slips.findLast(
        ({ slip: { balance }, padding: { pad } }) =>
          balance.amount.currency === currency &&
          [pad.account, pad.source_account].some((name) => isIn(account, name)),
      )?.slip.balance;
      if (slip) {
        hints.set(placeOf(entry), `${reasonOf(slip)}. ${adviceOf(slip)}`);
      } else if (moved && gap.abs().lte(asserted.tolerance)) {
        hints.set(
          placeOf(entry),
          `This balance holds once the one of ${moved.date} for ${moved.account} is corrected`,
        );
      }
    }
  }

  const found = slips.map(({ slip, padding }): EntryError => {
    const { balance, code } = slip;
    const { account, amount } = balance;
    const at = getDirectiveSourceLocation(balance);
    const isOfWrite = isWritten(padding.pad);
    const message = [
      reasonOf(slip),
      effectOf(slip, padding),
      adviceOf(slip, { isNeeded: padding.isNeeded, isOfWrite }),
    ].join(". ");
    return {
      key: [code, account, amount.number, amount.currency].join("\u0000"),
      error: {
        message,
        code,
        severity: "error",
        source: at && { filename: at.filename, lineno: at.lineno },
      },
    };
  });
  return { found, hints };
}

/** Whether the lines `written` may hold a balance: most writes bring none. */
const mayAssert = (
  { files }: LedgerFiles,
  written: readonly ReplacedSourceRange[],
): boolean =>
  [...Map.groupBy(written, ({ file }) => file)].some(([file, ranges]) => {
    const lines = (files[file] ?? "").split("\n");
    return ranges.some(({ startLine, lineCount }) =>
      lines
        .slice(startLine, startLine + lineCount)
        .some((line) => /\bbalance\b/u.test(line)),
    );
  });

/**
 * `errors` of the ledger a write would leave, with the balances it brings that
 * only a pad makes hold first, and the reason in the `hint` of those that fail.
 *
 * `written` are the lines of the entries the write brings. Where an entry is
 * replaced, `replaced` is the ledger and the lines it had: a balance that had
 * the same error there is not new.
 */
export async function withBalanceErrors(
  errors: readonly BeancountErrorPublic[],
  ledger: LedgerFiles,
  written: readonly ReplacedSourceRange[],
  replaced?: ReplacedEntries,
): Promise<BeancountErrorPublic[]> {
  if (!mayAssert(ledger, written)) return [...errors];
  // The parse the errors are from, which places no entry: where no balance
  // fails or has a slip, whoever wrote it, there is no need of another.
  const { files, entryPoint, repoPaths } = ledger;
  const snapshot = await parseLedgerFiles(files, entryPoint, { repoPaths });
  const fails = errors.some(({ code }) => FAILED_CODES.has(code ?? ""));
  if (!fails && readBalances(snapshot, ledger, () => true).found.length === 0) {
    return [...errors];
  }
  const reading = async (from: LedgerFiles, lines: typeof written) =>
    readBalances(await parsePlaced(from), from, startsIn(lines));
  const { found, hints } = await reading(ledger, written);
  const had =
    found.length > 0 && replaced
      ? (await reading(replaced.ledger, replaced.lines)).found
      : [];
  return [
    ...notHad(found, had).map(({ error }) => error),
    ...errors.map((error) => {
      const { source, code } = error;
      const hint =
        source && FAILED_CODES.has(code ?? "")
          ? hints.get(`${source.filename}:${source.lineno}`)
          : undefined;
      return hint ? { ...error, hint } : error;
    }),
  ];
}
