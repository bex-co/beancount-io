import {
  ACCOUNT_CHARACTER,
  ACCOUNT_END,
} from "@/common/lib/editor/beancount-token-patterns";
import { endsInsideString } from "@/common/lib/editor/monaco-beancount-actions";

// Also a name the ledger refuses for how a component starts, such as one typed
// in lowercase so far: its amount stays with its currency all the same.
const POSTING_ACCOUNT = new RegExp(
  String.raw`^([ \t]+)(?:[*!&#?%A-Z][ \t]+)?\p{Lu}${ACCOUNT_CHARACTER}*` +
    `(?::${ACCOUNT_CHARACTER}+)+${ACCOUNT_END}`,
  "u",
);
// Match units at the start of the suffix and costs or prices after their
// markers. A comma can introduce an amount after a cost date or label.
// Consume quoted labels and comments before looking for further amounts.
const POSTING_AMOUNTS =
  /"(?:\\.|[^"\\])*(?:"|\\?$)|;.*|(^|[{,@#])[ \t]*(?!\d{4,}[-/]\d+[-/]\d+(?=[, \t}]))(?=[-+(\d.])([+\-*/().,\d](?:[+\-*/().,\d \t]*[+\-*/().,\d])?)[ \t]+((?:[A-Z]|\/[A-Z0-9'._-]*[A-Z])[A-Z0-9'._-]*)(?=[ \t;,{}@]|$)/dgu;
const BREAK_AFTER_PADDING = /[ \t]+(?=[^ \t])/g;

interface AmountColumns {
  start: number;
  numberEnd: number;
  end: number;
}

interface PostingColumns {
  indent: number;
  units?: AmountColumns;
  amounts: AmountColumns[];
  breaks: number[];
  /** The line's `wrapStops`, up to where it can no longer split an amount. */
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
    const account = POSTING_ACCOUNT.exec(line);
    if (!account) return;
    const suffixStart = account[0].length;
    const stops = wrapStops(line, tabSize, wideColumns);
    // Once Monaco can wrap after the currency, the rest cannot split it from
    // its amount. Include the next character so it sees that wrap point.
    const amounts: AmountColumns[] = [];
    let units: AmountColumns | undefined;
    let lastAmountEnd = 0;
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
    if (!amounts.length) return;
    const next = /[ \t]+(?=[^ \t])/.exec(line.slice(lastAmountEnd));
    const end = next
      ? lastAmountEnd + next.index + next[0].length + 1
      : line.length;
    postings.push({
      indent: stops[account[1].length],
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

function countPostingSplits(
  posting: PostingColumns,
  width: number,
  indent: Indent,
  tabSize: number,
) {
  const additionalTabs = indents.length - indents.indexOf(indent) - 1;
  const continuationIndent =
    additionalTabs === 0
      ? posting.indent
      : (Math.floor(posting.indent / tabSize) + additionalTabs) * tabSize;
  const continuationWidth =
    width - (continuationIndent + 2 <= width ? continuationIndent : 0);
  let lineStart = 0;
  let limit = width;
  let amountIndex = 0;
  let total = 0;
  let units = 0;
  const { stops } = posting;
  const last = stops.length - 1;
  while (limit < stops[last] && amountIndex < posting.amounts.length) {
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
    while (amountIndex < posting.amounts.length) {
      const amount = posting.amounts[amountIndex];
      if (breakAt <= amount.start) break;
      if (breakAt < amount.end) {
        total++;
        if (amount === posting.units) units++;
      }
      amountIndex++;
    }
    lineStart = breakAt;
    limit = lineStart + continuationWidth;
  }
  return { total, units };
}

export function choosePostingWrap(
  viewportColumn: number,
  postings: readonly PostingColumns[],
  tabSize: number,
): PostingWrap {
  if (viewportColumn <= 0 || !postings.length) return defaultPostingWrap;
  const requiredWidth = (amount: AmountColumns, indent: number) =>
    amount.end - amount.start + indent;
  const fitting = postings
    .map((posting) => ({
      ...posting,
      amounts: posting.amounts.filter(
        (amount) => requiredWidth(amount, posting.indent) <= viewportColumn,
      ),
    }))
    .filter((posting) => posting.amounts.length > 0);
  if (!fitting.length) return defaultPostingWrap;
  /** Stops counting past `most`: such a wrap is not taken anyway. */
  const countSplits = (width: number, indent: Indent, most: number) => {
    let total = 0;
    let units = 0;
    for (const posting of fitting) {
      const splits = countPostingSplits(posting, width, indent, tabSize);
      total += splits.total;
      units += splits.units;
      if (total > most) break;
    }
    return { total, units };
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
      if (countSplits(padding, indent, 0).total === 0) {
        return {
          wordWrap: "bounded",
          wordWrapColumn: padding,
          wrappingIndent: indent,
        };
      }
    }
  }

  let best = defaultPostingWrap;
  let fewest = { total: Infinity, units: Infinity };
  for (let width = viewportColumn; width >= minFit; width--) {
    for (const indent of indents) {
      const splits = countSplits(width, indent, fewest.total);
      if (
        splits.total > fewest.total ||
        (splits.total === fewest.total && splits.units >= fewest.units)
      )
        continue;
      best = {
        wordWrap: width === viewportColumn ? "on" : "bounded",
        wordWrapColumn: width === viewportColumn ? 80 : width,
        wrappingIndent: indent,
      };
      if (splits.total === 0) return best;
      fewest = splits;
    }
  }
  return best;
}
