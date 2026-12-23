import BigNumber from "bignumber.js";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import {
  bodyLines,
  indexBlocks,
  NOT_POSTING,
  type BlockIndex,
} from "./block-index";
import { readCrossFileSource } from "./cross-file-order";
import { bookedNumber } from "./decimal-context";
import {
  beancountPluginRuns,
  collectLedgerPlugins,
} from "./plugins/collect-plugins";
import {
  divided,
  fitted,
  numberExpressions,
  postingDecimals,
  type Decimal,
} from "./posting-syntax-errors";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { isTransactionBlock, loadedFiles } from "./source-slice";
import { stockTokens } from "./stock-token-walk";
import { utcDate } from "./utc-date";

/** rustledger's `unique_prices` error, raised for every same-day repeat. */
const DUPLICATE = /^Duplicate price for (\S+?)\/(\S+) on (\d{4}-\d{2}-\d{2})$/u;
const MESSAGE = "Disagreeing price entries";
/** Cheap pre-filter for a `price` directive header (spaced or date-glued). */
const MAYBE_PRICE_LINE = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t\r]*price`,
  "u",
);
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/u;
const IMPLICIT_PRICES = new Set([
  "beancount.plugins.implicit_prices",
  // `auto` runs it, after auto_accounts (w31-routine/155).
  "beancount.plugins.auto",
]);
const UNIQUE_PRICES = new Set([
  "beancount.plugins.unique_prices",
  "beancount.plugins.pedantic",
]);

/** Canonical equality key for a finite Decimal (`100` and `100.00` agree; `-0` is `0`). */
function bigNumberKey(value: BigNumber): string {
  return value.isZero() ? "0" : value.toExponential();
}

/** A number's value as a canonical key, so `100` and `100.00` agree, as Decimals do. */
function decimalKey(number: string): string {
  const plain = number.replace(/,/gu, "").replace(/\.$/u, "");
  const parsed = bookedNumber(plain);
  if (parsed !== undefined && parsed.isFinite()) {
    return bigNumberKey(parsed);
  }
  const negative = plain.startsWith("-");
  const [whole = "", fraction = ""] = plain.replace(/^[-+]/u, "").split(".");
  const digits = whole.replace(/^0+/u, "") || "0";
  const decimals = fraction.replace(/0+$/u, "");
  const key = decimals ? `${digits}.${decimals}` : digits;
  return negative && key !== "0" ? `-${key}` : key;
}

const absDecimal = (number: Decimal): Decimal => ({
  value: number.value.abs(),
  exponent: number.exponent,
});

function countNewlines(source: string): number {
  let count = 0;
  for (
    let at = source.indexOf("\n");
    at !== -1;
    at = source.indexOf("\n", at + 1)
  ) {
    count += 1;
  }
  return count;
}

function blockHeader(text: string): string {
  const newline = text.indexOf("\n");
  return newline === -1 ? text : text.slice(0, newline);
}

/** Canonical `YYYY-MM-DD` for a valid calendar date token, or `undefined`. */
function validSourceDate(token: string): string | undefined {
  const canonical = sourceDateOf(token);
  if (canonical === undefined) return undefined;
  const parts = ISO_DATE.exec(canonical);
  if (parts === null) return undefined;
  const year = Number(parts[1]);
  const month = Number(parts[2]);
  const day = Number(parts[3]);
  const date = utcDate(year, month - 1, day);
  if (
    year < 1 ||
    year > 9999 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return undefined;
  }
  return canonical;
}

interface WrittenPrice {
  date: string;
  base: string;
  quote: string;
  key: string;
}

/**
 * Parse a normalized `price` directive header using stock Beancount's lexer and
 * Python `Decimal` expression evaluator: handles arithmetic expressions,
 * leading `+`, trailing `.`, date-gluing, currency-gluing, futures currencies,
 * single-letter currencies, and comments (w31-routine/608).
 */
function parseWrittenPrice(
  header: string,
  endsFile: boolean,
): WrittenPrice | undefined {
  if (!MAYBE_PRICE_LINE.test(header)) return undefined;
  const walk = stockTokens(header, endsFile);
  if (walk.stop?.end !== true) return undefined;
  const dateToken = walk.tokens[walk.at];
  if (!walk.take("DATE") || !walk.take("PRICE")) return undefined;
  const baseToken = walk.tokens[walk.at];
  if (!walk.take("CURRENCY", "CAPITAL")) return undefined;
  const exprStart = walk.tokens[walk.at]?.start;
  if (exprStart === undefined || !walk.expression()) return undefined;
  const exprEnd = walk.tokens[walk.at - 1]!.end;
  const quoteToken = walk.tokens[walk.at];
  if (!walk.take("CURRENCY", "CAPITAL") || walk.at !== walk.tokens.length) {
    return undefined;
  }
  const date = validSourceDate(header.slice(dateToken!.start, dateToken!.end));
  if (date === undefined) return undefined;
  const exprText = header.slice(exprStart, exprEnd);
  const expressions = numberExpressions(exprText);
  if (
    expressions.length !== 1 ||
    expressions[0]!.start !== 0 ||
    expressions[0]!.end !== exprText.length
  ) {
    return undefined;
  }
  return {
    date,
    base: header.slice(baseToken!.start, baseToken!.end),
    quote: header.slice(quoteToken!.start, quoteToken!.end),
    key: bigNumberKey(expressions[0]!.value.value),
  };
}

type Candidate = { file: string; line: number; key: string | null };

/**
 * The price a posting line implies under `implicit_prices`, in `quote`: its
 * `@`/`@@` price, else its cost when it adds to a position; `{ key: null }`
 * when the line implies a `base`/`quote` price whose number is elided or
 * cannot be evaluated from the line alone. Supports all `[A-Z]` and symbol
 * posting flags and arithmetic expressions via `postingDecimals`.
 */
function impliedPrice(
  line: string,
  base: string,
  quote: string,
): { key: string | null } | null {
  if (NOT_POSTING.test(line)) return null;
  const posting = postingDecimals(line);
  if (posting === undefined || posting.units.currency !== base) return null;
  const units = posting.units.number;
  if (posting.price !== undefined) {
    if (posting.price.currency !== quote) return null;
    const priceNumber = posting.price.number;
    if (priceNumber === undefined) return { key: null };
    if (!posting.price.total) {
      return { key: bigNumberKey(priceNumber.value) };
    }
    if (units === undefined || units.value.isZero()) return null;
    const perUnit = divided(priceNumber, absDecimal(units));
    return { key: perUnit === null ? null : bigNumberKey(perUnit.value) };
  }
  // A sale at cost reduces the position, and Beancount prices no reduction.
  if (
    posting.cost === undefined ||
    units === undefined ||
    units.value.isNegative()
  ) {
    return null;
  }
  const cost = posting.cost.amount;
  if (cost?.currency !== quote) return null;
  if (posting.cost.total) {
    if (cost.hashed || cost.per === undefined || units.value.isZero()) {
      return { key: null };
    }
    const perUnit = divided(cost.per, absDecimal(units));
    return { key: perUnit === null ? null : bigNumberKey(perUnit.value) };
  }
  if (!cost.hashed) {
    return {
      key: cost.per === undefined ? null : bigNumberKey(cost.per.value),
    };
  }
  if (
    units.value.isZero() ||
    (cost.per === undefined && cost.total === undefined)
  ) {
    return { key: null };
  }
  const absUnits = absDecimal(units);
  const perPart =
    cost.per === undefined
      ? { value: new BigNumber(0), exponent: 0 }
      : fitted(
          cost.per.value.times(absUnits.value),
          cost.per.exponent + absUnits.exponent,
        );
  const totalAmount =
    cost.total === undefined
      ? perPart
      : fitted(
          perPart.value.plus(cost.total.value),
          Math.min(perPart.exponent, cost.total.exponent),
        );
  const perUnit = divided(totalAmount, absUnits);
  return { key: perUnit === null ? null : bigNumberKey(perUnit.value) };
}

/**
 * Where Beancount reports a group's disagreement: it sorts the day's entries
 * by line (not file), keeps one entry per number, the last of each, and names
 * the one for the first number. Price lines are read off the source, and when
 * `implicit_prices` ran first each priced posting too, on its transaction's
 * line.
 */
function disagreementLocator(
  implicit: boolean,
  index: BlockIndex,
  getOrder: () => readonly string[],
  lastLineOf: (file: string) => number,
) {
  return (
    date: string,
    base: string,
    quote: string,
  ): { file: string; line: number } | null => {
    const candidates: Candidate[] = [];
    for (const file of getOrder()) {
      const lastLine = lastLineOf(file);
      for (const block of index.blocks(file)) {
        const header = blockHeader(block.text);
        if (sourceDateOf(header) !== date) continue;
        const line = block.startLine + 1;
        const price = parseWrittenPrice(header, block.startLine === lastLine);
        if (price !== undefined) {
          if (
            price.date === date &&
            price.base === base &&
            price.quote === quote
          ) {
            candidates.push({ file, line, key: price.key });
          }
          continue;
        }
        if (!implicit || !isTransactionBlock(block)) continue;
        for (const { text } of bodyLines(block)) {
          const implied = impliedPrice(text, base, quote);
          if (implied !== null) candidates.push({ file, line, ...implied });
        }
      }
    }
    candidates.sort((a, b) => a.line - b.line);
    const first = candidates[0]?.key;
    if (first === null || first === undefined) return null;
    const at = candidates.findLast((candidate) => candidate.key === first);
    return at ? { file: at.file, line: at.line } : null;
  };
}

/**
 * Whether Beancount's `unique_prices` sees `implicit_prices`' prices: plugins
 * run in the order declared, so only when that one comes first. `pedantic`
 * carries no `implicit_prices` of its own, so under it, or with
 * `unique_prices` declared first, a buy at 100 beside a written price of 101
 * was refused as disagreeing where bean-check accepts it (w21/754).
 */
function implicitPricesSeen(entryPointSource: string | undefined): {
  declared: boolean;
  seen: boolean;
} {
  const plugins = collectLedgerPlugins(entryPointSource);
  const implicit = plugins.findIndex((name) => IMPLICIT_PRICES.has(name));
  const unique = plugins.findIndex((name) => UNIQUE_PRICES.has(name));
  return {
    declared: implicit !== -1,
    seen: implicit !== -1 && (unique === -1 || implicit < unique),
  };
}

/** Each price the source writes, as a `price` line. */
function writtenPrices(
  index: BlockIndex,
  order: readonly string[],
  lastLineOf: (file: string) => number,
): WrittenPrice[] {
  const prices: WrittenPrice[] = [];
  for (const file of order) {
    const lastLine = lastLineOf(file);
    for (const block of index.blocks(file)) {
      const price = parseWrittenPrice(
        blockHeader(block.text),
        block.startLine === lastLine,
      );
      if (price !== undefined) prices.push(price);
    }
  }
  return prices;
}

/**
 * Beancount's `unique_prices` refuses a day's prices for a pair only when they
 * disagree: "Disagreeing price entries", once per pair and day. rustledger's
 * raises "Duplicate price for VTI/USD on 2024-01-08" for every repeat, equal
 * ones too and without a location, so a ledger bean-check passes read as
 * broken (w21/735). Each such error is judged against the day's prices: in the
 * booked stream (`directives`) when `implicit_prices` ran first, its own
 * included, and otherwise as the source writes them. It is dropped
 * when they agree, and otherwise replaced by Beancount's one error, on the
 * line bean-check gives where the source shows it. Declared by its Beancount
 * name or through `pedantic`, which rustledger's own `pedantic` leaves out,
 * every day is judged (w21/739).
 */
export function reconcileUniquePriceErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  // Since 0.25 the engine's own run reports in Beancount's words, without
  // the pair and day: each day is judged again, and its report gives way
  // (w6/m14).
  const engineJudged = errors.some((error) => error.message === MESSAGE);
  const declared =
    engineJudged ||
    beancountPluginRuns(files[entryPoint], "unique_prices").length > 0;
  if (!declared && !errors.some((error) => DUPLICATE.test(error.message))) {
    return [...errors];
  }
  const index = indexBlocks(files, readCrossFileSource);
  let order: readonly string[] | undefined;
  const getOrder = () => (order ??= loadedFiles(files, entryPoint));
  const lastLines = new Map<string, number>();
  const lastLineOf = (file: string): number => {
    let last = lastLines.get(file);
    if (last === undefined) {
      last = countNewlines(files[file] ?? "");
      lastLines.set(file, last);
    }
    return last;
  };
  // The stream's prices, unless they hold implicit ones the check ran before.
  const implicit = implicitPricesSeen(files[entryPoint]);
  const prices =
    !implicit.declared || implicit.seen
      ? directives.flatMap((directive) =>
          directive.type === "price"
            ? [
                {
                  date: directive.date,
                  base: directive.currency,
                  quote: directive.amount.currency,
                  key: decimalKey(directive.amount.number),
                },
              ]
            : [],
        )
      : writtenPrices(index, getOrder(), lastLineOf);
  const days = new Map<
    string,
    { date: string; base: string; quote: string; numbers: Set<string> }
  >();
  for (const { date, base, quote, key: numberKey } of prices) {
    const key = `${date} ${base}/${quote}`;
    const day = days.get(key) ?? { date, base, quote, numbers: new Set() };
    day.numbers.add(numberKey);
    days.set(key, day);
  }
  const locate = disagreementLocator(
    implicit.seen,
    index,
    getOrder,
    lastLineOf,
  );
  const judged = new Set<string>();
  const reconciled: BeancountError[] = [];
  const judge = (key: string) => {
    const day = days.get(key);
    if (judged.has(key) || day === undefined) return;
    judged.add(key);
    if (day.numbers.size < 2) return;
    const at = locate(day.date, day.base, day.quote);
    reconciled.push({
      message: at
        ? MESSAGE
        : `${MESSAGE} (${day.base}/${day.quote} on ${day.date})`,
      code: "PLUGIN",
      phase: "plugin",
      hint: null,
      file: at?.file ?? null,
      line: at?.line ?? null,
      column: at ? 1 : null,
      end_line: null,
      end_column: null,
      severity: "error",
    });
  };
  for (const error of errors) {
    if (error.message === MESSAGE) continue;
    const duplicate = DUPLICATE.exec(error.message);
    if (duplicate === null) {
      reconciled.push(error);
      continue;
    }
    const [, base = "", quote = "", date = ""] = duplicate;
    judge(`${date} ${base}/${quote}`);
  }
  if (declared) for (const key of days.keys()) judge(key);
  return reconciled;
}
