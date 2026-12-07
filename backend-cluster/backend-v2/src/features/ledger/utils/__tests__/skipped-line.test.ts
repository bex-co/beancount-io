import { isSkippedLine } from "../skipped-line";

/**
 * w31-routine/099, w31-routine/269: Beancount's lexer skips a column-0 line that starts with
 * `*`, `:`, `!`, `&`, `?` or `%`, or with a `#` no tag character follows. It
 * reads `#` and a letter, a digit or one of `-_/.` as a tag and the rest of
 * the line as tokens, so a quote there opens a string and a directive after
 * the tag is read. The ledger service reads the same (`isSkippedLine` in its
 * `parseable-files.ts`).
 */
describe("isSkippedLine", () => {
  it.each([
    "# comment",
    "# It's 5\" wide",
    "#!shebang",
    "##x",
    "#été",
    "#",
    "#\r",
    "#\t",
    "* heading",
    ":tag:",
    "!x",
    "&x",
    "?x",
    "%x",
  ])("skips %j", (line) => {
    expect(isSkippedLine(line)).toBe(true);
  });

  it.each([
    "#TODO reconcile",
    '#NOTE bought a 27" monitor',
    '#review 2026-08-30 * "Coffee"',
    "#2026",
    "#a",
    "#A",
    "#-x",
    "#_x",
    "#/x",
    "#.x",
    '2026-08-30 * "x"',
    "  Assets:Cash  1 USD",
    "; comment",
    "",
  ])("reads %j", (line) => {
    expect(isSkippedLine(line)).toBe(false);
  });
});
