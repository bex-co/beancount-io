import { format, isValid, parse } from "date-fns";
import { CivilDate, ISO_PATTERN } from "./date-picker-utils";

// Typed dates parse here, apart from date-picker-utils: date-fns' `parse`
// serves only date inputs, and every page's entry chunk carries that module.

/**
 * Arabic-Indic (U+0660–0669) and Persian (U+06F0–06F9) decimal digits as
 * ASCII, so a Gregorian date typed in a Persian or Arabic layout reads the
 * same as its ASCII writing (w4/325). Each block's low nibble is its value;
 * nothing else is treated as a digit.
 */
function asciiDigits(text: string): string {
  return text.replace(/[\u0660-\u0669\u06F0-\u06F9]/g, (digit) =>
    String(digit.charCodeAt(0) & 0xf),
  );
}

/**
 * Strict calendar-date parse under exactly one locale pattern plus the ISO
 * fallback; rejects partial text and month-length rollover. Never tries
 * several orderings: input matching neither pattern is invalid, so a
 * day-first string under a month-first language (or vice versa) is refused
 * rather than silently reinterpreted. Returns the canonical `yyyy-MM-dd`
 * civil day, independent of the browser timezone.
 */
export function parseStrictCalendarDate(
  input: string,
  displayPattern: string,
): string | undefined {
  const trimmed = asciiDigits(input.trim());
  if (!trimmed) return undefined;

  for (const pattern of [displayPattern, ISO_PATTERN]) {
    const parsed = parse(trimmed, pattern, new CivilDate(0));
    if (isValid(parsed) && format(parsed, pattern) === trimmed) {
      return format(parsed, ISO_PATTERN);
    }
  }
  return undefined;
}
