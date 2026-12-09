import type * as monaco from "monaco-editor";
import { endsInsideString } from "@/common/lib/editor/monaco-beancount-actions";

const POSTING_AMOUNT =
  /^([ \t]+)(?:[*!&#?%A-Z][ \t]+)?\p{Lu}[\p{L}\p{N}-]*(?::[\p{L}\p{N}-]+)+[ \t]+(?=[-+(\d.])([+\-*/().,\d](?:[+\-*/().,\d \t]*[+\-*/().,\d])?)[ \t]+([A-Z][A-Z0-9'._-]*)(?=[ \t;{}@]|$)/du;
const BREAK_AFTER_PADDING = /[ \t]+(?=[^ \t])/g;

interface PostingColumns {
  indent: number;
  amountStart: number;
  numberEnd: number;
  currencyEnd: number;
  lineEnd: number;
  breaks: number[];
}

export function readPostingColumns(
  editor: monaco.editor.IStandaloneCodeEditor,
  lines: readonly string[],
): PostingColumns[] {
  const postings: PostingColumns[] = [];
  let insideString = false;
  lines.forEach((line, index) => {
    const startsInString = insideString;
    insideString = endsInsideString(line, insideString);
    if (startsInString) return;
    const match = POSTING_AMOUNT.exec(line);
    if (!match?.indices) return;
    const [, indent, number, currency] = match.indices;
    if (!indent || !number || !currency) return;
    const column = (offset: number) =>
      editor.getVisibleColumnFromPosition({
        lineNumber: index + 1,
        column: offset + 1,
      }) - 1;
    // Once Monaco can wrap after the currency, the rest cannot split it from
    // its amount. Include the next character so it sees that wrap point.
    const next = /[ \t]+(?=[^ \t])/.exec(line.slice(currency[1]));
    const end = next
      ? currency[1] + next.index + next[0].length + 1
      : line.length;
    postings.push({
      indent: column(indent[1]),
      amountStart: column(number[0]),
      numberEnd: column(number[1]),
      currencyEnd: column(currency[1]),
      lineEnd: column(end),
      breaks: Array.from(
        line.slice(0, end).matchAll(BREAK_AFTER_PADDING),
        (space) => column(space.index + space[0].length),
      ).reverse(),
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

function splitsAmount(
  posting: PostingColumns,
  width: number,
  indent: Indent,
  tabSize: number,
): boolean {
  const additionalTabs = indents.length - indents.indexOf(indent) - 1;
  const continuationIndent =
    additionalTabs === 0
      ? posting.indent
      : (Math.floor(posting.indent / tabSize) + additionalTabs) * tabSize;
  const continuationWidth =
    width - (continuationIndent + 2 <= width ? continuationIndent : 0);
  let lineStart = 0;
  let limit = width;
  while (limit < posting.lineEnd && lineStart < posting.currencyEnd) {
    // Monaco wraps at the last word break it can reach, or at the column
    // itself when the run of padding offers no break that fits.
    const breakAt =
      posting.breaks.find(
        (point) =>
          point > lineStart &&
          point <= limit &&
          limit - point < continuationWidth,
      ) ?? limit;
    if (breakAt > posting.amountStart && breakAt < posting.currencyEnd)
      return true;
    lineStart = breakAt;
    limit = lineStart + continuationWidth;
  }
  return false;
}

export function choosePostingWrap(
  viewportColumn: number,
  postings: readonly PostingColumns[],
  tabSize: number,
): PostingWrap {
  if (viewportColumn <= 0 || !postings.length) return defaultPostingWrap;
  const requiredWidth = ({
    amountStart,
    currencyEnd,
    indent,
  }: PostingColumns) => currencyEnd - amountStart + indent;
  const fitting = postings.filter(
    (posting) => requiredWidth(posting) <= viewportColumn,
  );
  if (!fitting.length) return defaultPostingWrap;
  const currencyOverflows = fitting.filter(
    ({ numberEnd, currencyEnd }) =>
      numberEnd <= viewportColumn && viewportColumn < currencyEnd,
  );
  const countSplits = (width: number, indent: Indent) =>
    fitting.reduce(
      (count, posting) =>
        count + Number(splitsAmount(posting, width, indent, tabSize)),
      0,
    );

  // If only the currency would overflow the first visual line, start the
  // continuation in the padding. Keep the usual deeper indent when it fits.
  if (currencyOverflows.length) {
    const padding = currencyOverflows.reduce(
      (column, { amountStart }) => Math.min(column, amountStart - 1),
      viewportColumn,
    );
    if (padding > 0) {
      for (const indent of indents) {
        if (countSplits(padding, indent) === 0) {
          return {
            wordWrap: "bounded",
            wordWrapColumn: padding,
            wrappingIndent: indent,
          };
        }
      }
    }
  }

  let best = defaultPostingWrap;
  let fewest = fitting.length + 1;
  const minFit = fitting.reduce(
    (width, posting) => Math.max(width, requiredWidth(posting)),
    1,
  );
  for (let width = viewportColumn; width >= minFit; width--) {
    for (const indent of indents) {
      const splits = countSplits(width, indent);
      if (splits >= fewest) continue;
      best = {
        wordWrap: width === viewportColumn ? "on" : "bounded",
        wordWrapColumn: width === viewportColumn ? 80 : width,
        wrappingIndent: indent,
      };
      if (splits === 0) return best;
      fewest = splits;
    }
  }
  return best;
}
