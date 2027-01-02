import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import type { BeancountErrorPublic } from "@/foundation/ledger-api-types";
import {
  getDirectiveSourceLocation,
  type LedgerSnapshot,
  type ReplacedSourceRange,
} from "@/foundation/rustledger";
import {
  divideWithPythonDecimalContext,
  writtenScale,
} from "@/foundation/rustledger/decimal-context";
import { SELF_PRICED_CODE } from "./self-prices";
import {
  daysWith,
  notHad,
  parsePlaced,
  parseUnplaced,
  startsIn,
  type EntryError,
  type LedgerFiles,
  type ReplacedEntries,
} from "./written-entries";

/**
 * A `price` directive that cannot be right, or not beside another of its day
 * (w31-routine/811).
 *
 * Beancount parses any price, and no check of it looks at the value. One below
 * zero turns a holding into a debt. With both directions of a pair on a day,
 * the one that is quoted less often is turned round and wins, so `price USD
 * 1.17 EUR` beside `price EUR 1.17 USD` takes the euros from 1.17 to 0.85. `bea`
 * refuses these before it writes (`quote_refusal` and `_price` in its
 * `adding.py`), and here they are new errors, which `allowInvalid` records.
 *
 * Only prices of one day are compared. From one day to another a right price
 * may do anything: a share splits, a coin crashes, a currency drops zeros.
 */
const NEGATIVE_PRICE_CODE = "NEGATIVE_PRICE";
const PRICE_CONFLICT_CODE = "PRICE_CONFLICT";

const PRICE_LINE = /^[\d/-]+\s*price(?![a-z])/u;

/** As many digits as a price that is turned round is given with. */
const TURNED_DIGITS = 6;

/** A rate that is off by more than this is another one, however it is rounded. */
const SAME_RATE_WITHIN = 0.01;

type PriceDirective = Extract<DirectiveJson, { type: "price" }>;

interface Price {
  date: string;
  base: string;
  quote: string;
  number: BigNumber;
  /** The number with the decimals it is typed with. */
  typed: string;
}

interface PlacedPrice extends Price {
  file: string;
  line: number;
  isWritten: boolean;
}

const priceOf = ({ date, currency, amount }: PriceDirective): Price => ({
  date,
  base: currency,
  quote: amount.currency,
  number: new BigNumber(amount.number),
  typed: amount.number,
});

const textOf = ({ base, typed, quote }: Price) =>
  `price ${base} ${typed} ${quote}`;
const entryOf = (price: Price) => `\`${price.date} ${textOf(price)}\``;

/** The day and the pair of a price, whichever way it is quoted. */
const dayOfPair = ({ date, base, quote }: Price) =>
  [date, ...[base, quote].sort()].join(" ");

/** What a price makes the other currency of its pair worth, as text. */
const turned = ({ number }: Price) =>
  divideWithPythonDecimalContext(1, number)
    .precision(TURNED_DIGITS, BigNumber.ROUND_HALF_EVEN)
    .toFixed();

/** The most that a number may have lost when it was rounded to be typed. */
const halfStep = ({ typed }: Price) =>
  new BigNumber(0.5).shiftedBy(-writtenScale(typed));

/**
 * Whether some rate reads as `one` in its direction and as `other` in the
 * opposite one, each rounded to the decimals that it is typed with.
 */
function mayBeOneRate(one: Price, other: Price): boolean {
  const product = (sign: number) =>
    one.number
      .plus(halfStep(one).times(sign))
      .times(other.number.plus(halfStep(other).times(sign)));
  return product(-1).lte(1) && product(1).gte(1);
}

const isNear = (one: Price, other: Price) =>
  one.number.times(other.number).minus(1).abs().lte(SAME_RATE_WITHIN);

/**
 * Whether two prices of a pair and a day say the same. In one direction that is
 * the same number. In two it is a rate that both can be rounded from, as
 * `0.8547` and `1.17`, but not one with so few digits that it is another rate:
 * `1` may be rounded from 1 / 1.90, and would take the euro from 1.90 to 1.00.
 *
 * `bea` asks that each turned round and rounded gives the other
 * (`reciprocal_agrees`). Of right pairs with four decimals each, that refuses a
 * third for EUR and USD: 1.1753 is 0.8508 turned round, and 0.8508 is 1.1754.
 */
const agree = (one: Price, other: Price): boolean =>
  one.base === other.base
    ? one.number.eq(other.number)
    : mayBeOneRate(one, other) && isNear(one, other);

/** Why a price disagrees with another of its day, which decides what to do. */
type Conflict = "value" | "direction" | "turned" | "coarse" | "beside coarse";

function conflictOf(price: Price, other: Price): Conflict {
  if (price.base === other.base) return "value";
  if (mayBeOneRate(price, other)) {
    const lost = (one: Price) => halfStep(one).div(one.number);
    return lost(price).gt(lost(other)) ? "coarse" : "beside coarse";
  }
  return price.number.eq(other.number) ? "turned" : "direction";
}

/** What to do about a price that disagrees with the `other` of the ledger. */
function waysOn(
  conflict: Conflict,
  price: Price,
  other: Price,
  isEdit: boolean,
): string {
  const precise = (one: Price, by: Price) =>
    entryOf({ ...one, typed: turned(by) });
  switch (conflict) {
    case "coarse":
      return `This price has too few decimals to say the same: write ${precise(price, other)}, or leave it out`;
    case "beside coarse":
      return `That line has too few decimals to say the same: correct it to ${precise(other, price)} first`;
    default: {
      const line = isEdit
        ? "delete that line first"
        : `correct that line to ${entryOf(price)} instead`;
      return conflict === "turned"
        ? `If this price is the wrong way round, it is the one of that line, and not needed. If that line is the wrong way round, ${line}`
        : `If this price is right, ${line}. If that line is right, this price is not needed`;
    }
  }
}

/**
 * Gives the line, in the files that a write finds, of a price that it leaves as
 * it is. Each file is split once, as a write may bring a year of prices.
 */
function lineFinder(
  ledger: LedgerFiles,
  found: LedgerFiles | undefined,
): (price: PlacedPrice) => number {
  const read = new Map<string, { now: string[]; was: string[] }>();
  return ({ file, line }) => {
    const { now, was } = read.get(file) ?? {
      now: ledger.files[file]!.split("\n"),
      was: found?.files[file]?.split("\n") ?? [],
    };
    read.set(file, { now, was });
    const text = now[line - 1]!;
    // An include that is added above it, or an entry that gets longer, moves it.
    return was[line - 1] === text ? line : was.lastIndexOf(text) + 1 || line;
  };
}

/**
 * The ledger's own prices, by day and pair. A price that `implicit_prices` makes
 * has no line, and a managed feed is no file of the repository: a ledger's own
 * price is there to override either.
 */
function ownPrices(
  { directives }: LedgerSnapshot,
  { repoPaths }: LedgerFiles,
  days: ReadonlySet<string>,
  written: readonly ReplacedSourceRange[],
): Map<string, PlacedPrice[]> {
  const own = repoPaths && new Set(repoPaths);
  const isWritten = startsIn(written);
  const prices = directives.flatMap((entry) => {
    if (entry.type !== "price" || !days.has(entry.date)) return [];
    const at = getDirectiveSourceLocation(entry);
    if (!at || (own && !own.has(at.filename))) return [];
    return {
      ...priceOf(entry),
      file: at.filename,
      line: at.lineno,
      isWritten: isWritten(entry),
    };
  });
  return Map.groupBy(prices, dayOfPair);
}

/**
 * The errors of the written ones of `prices`. `found` is the ledger that the
 * write finds, whose lines the reader has.
 */
function readPrices(
  prices: ReadonlyMap<string, readonly PlacedPrice[]>,
  ledger: LedgerFiles,
  found?: ReplacedEntries,
): EntryError[] {
  const errors: EntryError[] = [];
  const lineOf = lineFinder(ledger, found?.ledger);
  /** What is explained once in a write, where a year of prices may be wrong. */
  const told = new Set<string>();
  const report = (
    { file, line, ...price }: PlacedPrice,
    code: string,
    what: string,
    why: () => string,
    { kind = code, key = [] }: { kind?: string; key?: readonly string[] } = {},
  ) => {
    errors.push({
      key: [code, ...key, price.base, price.quote, price.number].join("\u0000"),
      error: {
        message: told.has(kind) ? what : `${what}${why()}`,
        code,
        severity: "error",
        source: { filename: file, lineno: line },
      },
    });
    told.add(kind);
  };

  for (const all of prices.values()) {
    // What the day has: a price that says the same as any of it brings no
    // conflict, so that two wrong lines can be corrected one after the other.
    const had = all.filter(({ isWritten }) => !isWritten);
    for (const price of all.filter(({ isWritten }) => isWritten)) {
      const { date, base, quote, number, typed } = price;
      if (base === quote) {
        report(
          price,
          SELF_PRICED_CODE,
          `${base} is priced in its own currency, as ${typed} ${quote}`,
          () =>
            ", which values nothing. Name the other currency in place of one of the two",
        );
        continue;
      }
      if (number.lt(0)) {
        report(
          price,
          NEGATIVE_PRICE_CODE,
          `${base} is priced at ${typed} ${quote}, below zero`,
          () =>
            `, so what is held of it would count as a debt. If the sign is a slip, write ${entryOf({ ...price, typed: number.negated().toFixed(writtenScale(typed)) })}`,
        );
        continue;
      }
      if (had.length === 0 || had.some((other) => agree(price, other))) {
        had.push(price);
        continue;
      }
      const other = had.find((one) => one.base === base) ?? had[0]!;
      const conflict = conflictOf(price, other);
      const makes =
        other.base === base || number.isZero()
          ? "is"
          : `makes ${other.base} ${turned(price)} ${other.quote},`;
      const where = other.isWritten
        ? `this write also gives ${other.base} on ${date}`
        : `${other.base} already has on ${date} (${other.file}:${lineOf(other)})`;
      report(
        price,
        PRICE_CONFLICT_CODE,
        `\`${textOf(price)}\` ${makes} not the ${other.typed} ${other.quote} that ${where}`,
        () =>
          `. Beancount would use only one of the two for that day. ${
            other.isWritten
              ? "Send the right one alone"
              : waysOn(conflict, price, other, Boolean(found?.lines.length))
          }`,
        { kind: `${conflict} ${other.isWritten}`, key: [date] },
      );
    }
  }
  return errors;
}

const pricedDays = (
  ledger: LedgerFiles,
  lines: readonly ReplacedSourceRange[],
) => daysWith(ledger, lines, (line) => PRICE_LINE.test(line));

/** Whether any price of `days` may have an error, by a parse that places none. */
function mayHaveErrors(
  { directives }: LedgerSnapshot,
  days: ReadonlySet<string>,
): boolean {
  const first = new Map<string, Price>();
  return directives.some((entry) => {
    if (entry.type !== "price" || !days.has(entry.date)) return false;
    const price = priceOf(entry);
    if (price.number.lt(0) || price.base === price.quote) return true;
    const other = first.get(dayOfPair(price));
    if (!other) first.set(dayOfPair(price), price);
    return other !== undefined && !agree(price, other);
  });
}

/**
 * `errors` of the ledger a write would leave, with the prices that it brings and
 * that cannot be right first.
 *
 * `written` are the lines of the entries the write brings. `replaced` is the
 * ledger that it finds, with the lines of those that it rewrites: a price that
 * stood there as it is now has no new error.
 */
export async function withPriceErrors(
  errors: readonly BeancountErrorPublic[],
  ledger: LedgerFiles,
  written: readonly ReplacedSourceRange[],
  replaced?: ReplacedEntries,
): Promise<BeancountErrorPublic[]> {
  const days = pricedDays(ledger, written);
  if (days.size === 0) return [...errors];
  if (!mayHaveErrors(await parseUnplaced(ledger), days)) return [...errors];

  const placed = await parsePlaced(ledger);
  let found = readPrices(
    ownPrices(placed, ledger, days, written),
    ledger,
    replaced,
  );
  if (found.length > 0 && replaced && replaced.lines.length > 0) {
    const was = await parsePlaced(replaced.ledger);
    const { ledger: before, lines } = replaced;
    found = notHad(
      found,
      readPrices(
        ownPrices(was, before, pricedDays(before, lines), lines),
        before,
      ),
    );
  }
  return [...found.map(({ error }) => error), ...errors];
}
