/**
 * The amounts in a Beancount line that the editor keeps on one visual line
 * (w23-routine/427).
 *
 * The editor wraps every file (`EditorView.lineWrapping`, w4/022), and a
 * wrapped line breaks at the last space that fits. In `-120.40 USD` that space
 * sits between the number and its currency, so on a phone the currency went to
 * a line of its own. code-editor.tsx marks each run found here
 * `white-space: pre`, which leaves no break inside it: the line breaks before
 * the run instead, and the amount moves to the next line whole.
 *
 * A run is a number and its currency, with the `{`, `{{`, `@` or `@@` that
 * opens a cost or price and the brace that closes one, so neither is left on a
 * line alone. Text inside strings and comments has none.
 *
 * Import-free so the unit runner can load it (the @codemirror packages are
 * ESM-only).
 */

const NUMBER = String.raw`[-+]?\d[\d,]*(?:\.\d*)?`;
/** Beancount's currency: uppercase-led, 2 to 24 characters, ending alphanumeric. */
const CURRENCY = String.raw`[A-Z][A-Z0-9'._-]{0,22}[A-Z0-9]`;
const AMOUNT_RUN = new RegExp(
  String.raw`(^|[ \t])((?:\{\{?|@@?[ \t]+)?${NUMBER}[ \t]+${CURRENCY}(?:\}\}?)?)(?=[ \t,]|$)`,
  "g",
);

/**
 * The line with every character of its strings (quotes included) replaced by
 * a quote, and cut at its comment, so the amount pattern finds nothing in
 * either. Escapes follow the highlighter: `\"` never closes a string.
 */
function codeOnly(
  line: string,
  startsInString: boolean,
): { code: string; endsInString: boolean } {
  let code = "";
  let inString = startsInString;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (inString) {
      if (ch === "\\" && i + 1 < line.length) {
        code += '""';
        i += 1;
        continue;
      }
      if (ch === '"') inString = false;
      code += '"';
      continue;
    }
    if (ch === ";") break;
    if (ch === '"') inString = true;
    code += ch;
  }
  return { code, endsInString: inString };
}

/**
 * The amount runs of one line, as `[from, to)` offsets into it, and whether
 * the line ends inside a string (Beancount strings may span lines).
 *
 * `maxLength` is the number of columns a wrapped line holds. A longer run is
 * left out: kept whole it would run past the right edge, where wrapping at its
 * space at least keeps it on screen.
 */
export function amountRuns(
  line: string,
  options: { startsInString?: boolean; maxLength?: number } = {},
): { runs: { from: number; to: number }[]; endsInString: boolean } {
  const { code, endsInString } = codeOnly(
    line,
    options.startsInString ?? false,
  );
  const maxLength = options.maxLength ?? Infinity;
  const runs: { from: number; to: number }[] = [];
  for (const match of code.matchAll(AMOUNT_RUN)) {
    const from = (match.index ?? 0) + match[1].length;
    const to = from + match[2].length;
    if (to - from <= maxLength) runs.push({ from, to });
  }
  return { runs, endsInString };
}

/** How many monospace columns fit in a line `width` px wide. */
export function lineColumns(width: number, charWidth: number): number {
  if (!(width > 0) || !(charWidth > 0)) return 0;
  return Math.floor(width / charWidth);
}
