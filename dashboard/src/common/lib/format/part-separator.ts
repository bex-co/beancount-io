/** Languages that join the parts of a line with something other than " · ". */
const SEPARATORS: Record<string, string> = {
  // Persian's zero `۰` is a dot at mid height, so a middle dot beside a
  // Persian digit reads as one more zero: "۱ ·" as "۱۰". Persian joins the
  // parts with its list comma (U+060C), as CLDR and its own lists write it.
  fa: "، ",
};

/**
 * What joins the parts of one line in `language`: "At market value · 1 at
 * cost (no price)" in English, "به ارزش بازار، ۱ به بهای تمام‌شده (بدون
 * قیمت)" in Persian. Mobile's `partSeparator` writes the same (w23-routine/388,
 * 390).
 */
export function partSeparator(language: string): string {
  return SEPARATORS[language.split(/[-_]/)[0]] ?? " · ";
}
