const DECIMAL_DIGIT = /^\p{Nd}$/u;

/**
 * Python's `int()` of a run of decimal digits, in any script, as Python's
 * `\d` (`\p{Nd}`) matches them: Unicode encodes each script's 0-9 as one run,
 * so a digit's value is its distance from the run's start.
 */
export function decimalValue(text: string): number {
  let value = 0;
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    let zero = code;
    while (DECIMAL_DIGIT.test(String.fromCodePoint(zero - 1))) zero -= 1;
    value = value * 10 + ((code - zero) % 10);
  }
  return value;
}
