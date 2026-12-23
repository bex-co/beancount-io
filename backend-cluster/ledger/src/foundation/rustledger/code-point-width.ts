/**
 * A width as Python's `len()` and format widths count it, in code points: a
 * character above U+FFFF (🍕, 𝐀) is two UTF-16 units and one column, and
 * counting units wrote its line one column short. Beancount's printer, Fava's
 * `align()` (w31-routine/656) and beanquery's text table (w31-routine/657) all
 * measure and pad this way.
 */
export const codePoints = (value: string) => [...value].length;

const blanks = (value: string, to: number) =>
  " ".repeat(Math.max(0, to - codePoints(value)));

/** Python's `str.ljust(to)`. */
export const padEnd = (value: string, to: number) => value + blanks(value, to);

/** Python's `str.rjust(to)`. */
export const padStart = (value: string, to: number) =>
  blanks(value, to) + value;
