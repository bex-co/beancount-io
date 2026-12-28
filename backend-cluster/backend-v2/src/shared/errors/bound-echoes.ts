/**
 * A refusal's text with what it echoes kept short and inert (w1/225, w31-routine/284).
 *
 * Messages interpolate the caller's input — a path, a query, an id, a
 * username — and a 5,000-character value came back whole, terminal escapes
 * and carriage returns included, on MCP, REST and GraphQL alike. A value
 * echoed with {@link echoValue} keeps its first {@link ECHO_MAX} characters
 * and an ellipsis. {@link boundEchoes} is the backstop every surface applies
 * to a whole message: a quoted span (`'…'`, `"…"`, `` `…` ``) longer than
 * {@link ECHO_MAX} is cut inside its quotes, and so is any other run of
 * non-space characters; every control character but tab and line feed is
 * escaped as `\uXXXX`. A quoted span is measured whole, so a value of short
 * words cannot slip past the bound the way it did when only runs were cut
 * (w31-routine/284). The prose around the quotes is the server's and stays whole.
 *
 * The backstop cannot tell a quote inside the value from the one that closes
 * it, so a value holding `" ` (a CSV row, a line of ledger text) ended its
 * span early and its tail read as prose (w31-routine/308). A message that quotes a
 * caller's value therefore passes it through {@link echoValue} where it is
 * built; the backstop is for a site that was missed.
 */
export const ECHO_MAX = 120;

// `\p{Cc}`: C0, DEL and C1.
const CONTROL = /(?![\t\n])\p{Cc}/gu;
const LONG_RUN = new RegExp(`\\S{${ECHO_MAX + 1},}`, "gu");
/** A run's closing quote or bracket, kept after the ellipsis so the message still reads. */
const CLOSER = /['"`)\]}]$/u;
const QUOTES = new Set(["'", '"', "`"]);
/**
 * What keeps a quote beside it from opening or closing a span: a letter or
 * digit (`isn't`, `ledgers'`), and the ellipsis a cut leaves, so that
 * bounding text twice cuts it the same way.
 */
const WORD = /[\p{L}\p{N}…]/u;

function escapeControls(text: string): string {
  return text.replace(
    CONTROL,
    (char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * The first `max` characters of `text`, by code point: an astral character
 * at the cut stays whole instead of leaving its lone high surrogate behind
 * (`text.slice(0, max)` counts UTF-16 units and splits it). The fast path
 * is exact: a text of at most `max` UTF-16 units holds at most `max`
 * characters.
 */
export function firstChars(text: string, max: number): string {
  return text.length <= max ? text : [...text].slice(0, max).join("");
}

/**
 * `text` whole when it holds at most `max` characters, else its first
 * `kept` characters (by code point, as {@link firstChars}) and `ellipsis`:
 * the character-counted cut `slice(0, max) + ellipsis` promised, without
 * splitting a character at the boundary.
 */
export function cutChars(
  text: string,
  max: number,
  ellipsis = "…",
  kept = max,
): string {
  if (text.length <= max) return text;
  const chars = [...text];
  return chars.length > max
    ? `${chars.slice(0, kept).join("")}${ellipsis}`
    : text;
}

/** The first `max` characters of `text` and an ellipsis, by code point. */
function cut(text: string, max = ECHO_MAX): string {
  return cutChars(text, max);
}

/** A caller's value as a message may quote it: controls escaped, at most {@link ECHO_MAX} characters. */
export function echoValue(value: string): string {
  return cut(escapeControls(value));
}

/**
 * {@link echoValue} with `suffix` written flush against it (`main.bean:4:`),
 * the two kept within {@link ECHO_MAX} together: the backstop reads them as
 * one run and would cut the suffix away with the value's tail (w31-routine/438).
 */
export function echoWithSuffix(value: string, suffix: string): string {
  const room = ECHO_MAX - 1 - [...suffix].length;
  return `${cut(escapeControls(value), room)}${suffix}`;
}

function cutRuns(text: string): string {
  return text.replace(LONG_RUN, (run) => {
    // The pattern counts UTF-16 units: a run of astral characters may still fit.
    const kept = cut(run);
    return kept === run ? run : `${kept}${CLOSER.exec(run)?.[0] ?? ""}`;
  });
}

/** The character before `index`, a whole surrogate pair included. */
function before(text: string, index: number): string | undefined {
  const code = text.charCodeAt(index - 1);
  return code >= 0xdc00 && code <= 0xdfff
    ? text.slice(Math.max(0, index - 2), index)
    : text[index - 1];
}

/** The character after `index`, a whole surrogate pair included. */
function after(text: string, index: number): string | undefined {
  const code = text.codePointAt(index + 1);
  return code === undefined ? undefined : String.fromCodePoint(code);
}

const isWord = (char: string | undefined) =>
  char !== undefined && WORD.test(char);

/** Whether the quote at `index` is escaped by an odd run of backslashes before it. */
function escaped(text: string, index: number): boolean {
  let slashes = 0;
  for (let i = index - 1; i >= 0 && text[i] === "\\"; i -= 1) slashes += 1;
  return slashes % 2 === 1;
}

/**
 * Every quoted span, as [opening index, closing index]. A quote opens a span
 * when no letter or digit touches it on the left, and the first quote of the
 * same kind that none touches on the right, and no backslash escapes, closes
 * it. Linear: each kind's closers are listed once and walked in order.
 */
function quotedSpans(text: string): [number, number][] {
  const closers = new Map<string, number[]>();
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (QUOTES.has(char) && !isWord(after(text, i)) && !escaped(text, i)) {
      const list = closers.get(char);
      if (list) list.push(i);
      else closers.set(char, [i]);
    }
  }
  const next = new Map<string, number>();
  const spans: [number, number][] = [];
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (!QUOTES.has(char) || isWord(before(text, i))) continue;
    const candidates = closers.get(char) ?? [];
    let k = next.get(char) ?? 0;
    while (k < candidates.length && candidates[k] <= i) k += 1;
    next.set(char, k);
    if (k === candidates.length) continue;
    spans.push([i, candidates[k]]);
    i = candidates[k];
  }
  return spans;
}

export function boundEchoes(text: string): string {
  const escapedText = escapeControls(text);
  let bounded = "";
  let from = 0;
  for (const [open, close] of quotedSpans(escapedText)) {
    bounded += cutRuns(escapedText.slice(from, open));
    bounded += `${escapedText[open]}${cut(escapedText.slice(open + 1, close))}${escapedText[close]}`;
    from = close + 1;
  }
  return bounded + cutRuns(escapedText.slice(from));
}
