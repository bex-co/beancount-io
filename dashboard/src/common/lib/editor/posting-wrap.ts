import {
  ACCOUNT_CHARACTER,
  ACCOUNT_END,
} from "@/common/lib/editor/beancount-token-patterns";
import { endsInsideString } from "@/common/lib/editor/monaco-beancount-actions";

// Also a name the ledger refuses for how a component starts, such as one typed
// in lowercase so far: its amount stays with its currency all the same.
const ACCOUNT =
  String.raw`\p{Lu}${ACCOUNT_CHARACTER}*` +
  `(?::${ACCOUNT_CHARACTER}+)+${ACCOUNT_END}`;
const ACCOUNT_NAME = new RegExp(ACCOUNT, "u");
/**
 * A line up to where its first amount can start: a posting, or a dated
 * `balance`, `price` or `custom` such as a budget.
 */
const BEFORE_AMOUNT = new RegExp(
  String.raw`^(?:([ \t]+)(?:[*!&#?%A-Z][ \t]+)?${ACCOUNT}` +
    String.raw`|\d{4,}[-/]\d+[-/]\d+[ \t]+(?:balance[ \t]+${ACCOUNT}` +
    String.raw`|price[ \t]+[^\s;]+` +
    String.raw`|custom(?:[ \t]+(?:"[^"]*"|${ACCOUNT}))+))`,
  "u",
);
// Match units at the start of the suffix, a balance's tolerance with them, and
// costs or prices after their markers. A comma can introduce an amount after a
// cost date or label. Consume quoted labels and comments before looking for
// further amounts.
const POSTING_AMOUNTS =
  /"(?:\\.|[^"\\])*(?:"|\\?$)|;.*|(^|[{,@#])[ \t]*(?!\d{4,}[-/]\d+[-/]\d+(?=[, \t}]))(?=[-+(\d.])([+\-*/().,\d](?:[+\-*/().,~\d \t]*[+\-*/().,\d])?)[ \t]+((?:[A-Z]|\/[A-Z0-9'._-]*[A-Z])[A-Z0-9'._-]*)(?=[ \t;,{}@]|$)/dgu;
const BREAK_AFTER_PADDING = /[ \t]+(?=[^ \t])/g;

interface Columns {
  start: number;
  end: number;
}

interface AmountColumns extends Columns {
  numberEnd: number;
}

interface PostingColumns {
  indent: number;
  account?: Columns;
  units?: AmountColumns;
  amounts: AmountColumns[];
  breaks: number[];
  /** The line's `wrapStops`, up to where it can no longer split anything. */
  stops: number[];
}

/** Monaco's `isFullWidthCharacter`. */
const WIDE = /[\u2e80-\ud7af\uf900-\ufaff\uff01-\uff5e]/;

/**
 * The column before each UTF-16 unit of `text`, and after the last, where
 * Monaco wraps it: `wideColumns` for a wide character, one for any other, a
 * mark or joiner too. The editor's own `getVisibleColumnFromPosition` counts a
 * letter and its marks as one, and so places an amount after `हिंदी` columns
 * before where Monaco wraps it.
 */
function wrapStops(
  text: string,
  tabSize: number,
  wideColumns: number,
): number[] {
  const stops = [0];
  let column = 0;
  for (const char of text) {
    if (char === "\t") column += tabSize - (column % tabSize);
    else if (char.length === 2) {
      // Two columns in any font, and never parted.
      column += 2;
      stops.push(column);
    } else column += WIDE.test(char) ? wideColumns : 1;
    stops.push(column);
  }
  return stops;
}

/**
 * `wideColumns` is how many columns the editor's font gives a wide character:
 * 1.69 for Chinese beside Menlo, say, since each comes from its own font.
 */
export function readPostingColumns(
  lines: readonly string[],
  tabSize: number,
  wideColumns: number,
): PostingColumns[] {
  const postings: PostingColumns[] = [];
  let insideString = false;
  lines.forEach((line) => {
    const startsInString = insideString;
    insideString = endsInsideString(line, insideString);
    if (startsInString) return;
    const before = BEFORE_AMOUNT.exec(line);
    if (!before) return;
    const suffixStart = before[0].length;
    const stops = wrapStops(line, tabSize, wideColumns);
    const account = ACCOUNT_NAME.exec(before[0]);
    // Once Monaco can wrap after the currency, the rest cannot split it from
    // its amount. Include the next character so it sees that wrap point.
    const amounts: AmountColumns[] = [];
    let units: AmountColumns | undefined;
    let lastAmountEnd = suffixStart;
    for (const match of line.slice(suffixStart).matchAll(POSTING_AMOUNTS)) {
      const [, , number, currency] = match.indices ?? [];
      if (!number || !currency) continue;
      lastAmountEnd = suffixStart + currency[1];
      const amount = {
        start: stops[suffixStart + number[0]],
        numberEnd: stops[suffixStart + number[1]],
        end: stops[lastAmountEnd],
      };
      if (match[1] === "") units = amount;
      amounts.push(amount);
    }
    const next = /[ \t]+(?=[^ \t])/.exec(line.slice(lastAmountEnd));
    const end = next
      ? lastAmountEnd + next.index + next[0].length + 1
      : line.length;
    postings.push({
      indent: stops[before[1]?.length ?? 0],
      account: account
        ? {
            start: stops[account.index],
            end: stops[account.index + account[0].length],
          }
        : undefined,
      units,
      amounts,
      breaks: Array.from(
        line.slice(0, end).matchAll(BREAK_AFTER_PADDING),
        (space) => stops[space.index + space[0].length],
      ).reverse(),
      stops: stops.slice(0, end + 1),
    });
  });
  return postings;
}

const indents = ["deepIndent", "indent", "same"] as const;
type Indent = (typeof indents)[number];
type PostingWrap = {
  wordWrap: "on" | "bounded";
  wordWrapColumn: number;
  wrappingIndent: Indent;
};

export const defaultPostingWrap: PostingWrap = {
  wordWrap: "on",
  wordWrapColumn: 80,
  wrappingIndent: "deepIndent",
};

/** A posting, and what of it a row of the editor has room for. */
interface FittingPosting extends PostingColumns {
  /** The account, then the amounts: what no wrap should cut. */
  wholes: Columns[];
}

/** What a wrap cuts. */
interface Splits {
  amounts: number;
  accounts: number;
  /** Those of `amounts` that are a posting's units, not a cost or a price. */
  units: number;
}

/**
 * Amounts come first: a file can have to cut one or the other, and a cut
 * number reads as another number.
 */
const compareSplits = (a: Splits, b: Splits) =>
  a.amounts - b.amounts || a.accounts - b.accounts || a.units - b.units;
const cutsNothing = ({ amounts, accounts }: Splits) => amounts + accounts === 0;

function countPostingSplits(
  posting: FittingPosting,
  width: number,
  indent: Indent,
  tabSize: number,
): Splits {
  const additionalTabs = indents.length - indents.indexOf(indent) - 1;
  const continuationIndent =
    additionalTabs === 0
      ? posting.indent
      : (Math.floor(posting.indent / tabSize) + additionalTabs) * tabSize;
  const continuationWidth =
    width - (continuationIndent + 2 <= width ? continuationIndent : 0);
  let lineStart = 0;
  let limit = width;
  let index = 0;
  const splits = { amounts: 0, accounts: 0, units: 0 };
  const { stops, wholes } = posting;
  const last = stops.length - 1;
  while (limit < stops[last] && index < wholes.length) {
    // The last stop the row reaches: a wide character can lie across `limit`.
    // No character takes less than a column, so none is past that index.
    let stop = Math.min(Math.floor(limit), last);
    while (stops[stop] > limit) stop--;
    // A row takes one character even if that is wider, as a tab can be.
    if (stops[stop] <= lineStart) stop++;
    // Monaco wraps at the last word break it can reach, or at that stop when
    // the run of padding offers no break that fits.
    const breakAt =
      posting.breaks.find(
        (point) =>
          point > lineStart &&
          point <= limit &&
          limit - point < continuationWidth,
      ) ?? stops[stop];
    while (index < wholes.length) {
      const whole = wholes[index];
      if (breakAt <= whole.start) break;
      if (breakAt < whole.end) {
        if (whole === posting.account) splits.accounts++;
        else splits.amounts++;
        if (whole === posting.units) splits.units++;
      }
      index++;
    }
    lineStart = breakAt;
    limit = lineStart + continuationWidth;
  }
  return splits;
}

export function choosePostingWrap(
  viewportColumn: number,
  postings: readonly PostingColumns[],
  tabSize: number,
): PostingWrap {
  if (viewportColumn <= 0 || !postings.length) return defaultPostingWrap;
  const requiredWidth = (whole: Columns, indent: number) =>
    whole.end - whole.start + indent;
  const fitting = postings
    .map((posting): FittingPosting => {
      const fits = (whole: Columns) =>
        requiredWidth(whole, posting.indent) <= viewportColumn;
      const amounts = posting.amounts.filter(fits);
      const { account } = posting;
      const wholes = account && fits(account) ? [account, ...amounts] : amounts;
      return { ...posting, amounts, wholes };
    })
    .filter((posting) => posting.wholes.length > 0);
  if (!fitting.length) return defaultPostingWrap;
  /** Stops counting past `most` amounts: such a wrap is not taken anyway. */
  const countSplits = (width: number, indent: Indent, most: number) => {
    const total: Splits = { amounts: 0, accounts: 0, units: 0 };
    for (const posting of fitting) {
      const splits = countPostingSplits(posting, width, indent, tabSize);
      total.amounts += splits.amounts;
      total.accounts += splits.accounts;
      total.units += splits.units;
      if (total.amounts > most) break;
    }
    return total;
  };

  // If only the currency would overflow the first visual line, start the
  // continuation in the padding. Keep the usual deeper indent when it fits.
  let padding = viewportColumn;
  let minFit = 1;
  for (const posting of fitting) {
    for (const amount of posting.amounts) {
      minFit = Math.max(minFit, requiredWidth(amount, posting.indent));
      if (amount.numberEnd <= viewportColumn && viewportColumn < amount.end) {
        // Monaco takes whole columns only.
        padding = Math.min(padding, Math.ceil(amount.start) - 1);
      }
    }
  }
  if (padding > 0 && padding < viewportColumn) {
    for (const indent of indents) {
      if (cutsNothing(countSplits(padding, indent, 0))) {
        return {
          wordWrap: "bounded",
          wordWrapColumn: padding,
          wrappingIndent: indent,
        };
      }
    }
  }

  let best = defaultPostingWrap;
  let fewest: Splits | undefined;
  for (let width = viewportColumn; width >= minFit; width--) {
    for (const indent of indents) {
      const splits = countSplits(width, indent, fewest?.amounts ?? Infinity);
      if (fewest && compareSplits(splits, fewest) >= 0) continue;
      best = {
        wordWrap: width === viewportColumn ? "on" : "bounded",
        wordWrapColumn: width === viewportColumn ? 80 : width,
        wrappingIndent: indent,
      };
      if (cutsNothing(splits)) return best;
      fewest = splits;
    }
  }
  return best;
}
