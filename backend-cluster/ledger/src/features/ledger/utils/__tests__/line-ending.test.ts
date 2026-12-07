import { appendBlocks, lineEndingOf, withLineEnding } from "../line-ending";

// w21/673: the add path wrote LF lines onto a CRLF file.
describe("lineEndingOf", () => {
  it("reads the first line's ending", () => {
    expect(lineEndingOf("a\r\nb\r\n")).toBe("\r\n");
    expect(lineEndingOf("a\nb\n")).toBe("\n");
    expect(lineEndingOf("")).toBe("\n");
    expect(lineEndingOf("no newline")).toBe("\n");
  });
});

it("does not double a block that already has CRLF", () => {
  expect(withLineEnding("a\r\nb\n", "\r\n")).toBe("a\r\nb\r\n");
});

// w5/1260: each block ends with format_entries' blank line, and the append put
// a separator after the one the last add left, so every add after the first
// sat below two blank lines. Fava appends "\n" + the entry.
describe("appendBlocks", () => {
  const OPEN = "2026-11-27 open Assets:Qa\n\n";
  const TX = '2026-11-28 * "Lunch"\n  Assets:Cash  -1 USD\n  Expenses:Food\n\n';

  it("writes one blank line before the block and one newline after it", () => {
    expect(appendBlocks("a\n", [OPEN])).toEqual({
      text: "a\n\n2026-11-27 open Assets:Qa\n",
      from: 3,
      blocks: [{ startLine: 2, lineCount: 1 }],
    });
  });

  it("adds after a previous add as it added the first time", () => {
    const first = appendBlocks("a\n", [OPEN]).text;
    expect(appendBlocks(first, [TX]).text).toBe(
      `a\n\n2026-11-27 open Assets:Qa\n\n${TX.trimEnd()}\n`,
    );
  });

  it.each([
    ["already ends with a blank line", "a\n\n"],
    ["ends with several", "a\n\n\n\n"],
    ["has no newline at the end", "a"],
  ])("adds one blank line to a file that %s", (_case, current) => {
    expect(appendBlocks(current, [OPEN])).toEqual({
      text: "a\n\n2026-11-27 open Assets:Qa\n",
      from: 3,
      blocks: [{ startLine: 2, lineCount: 1 }],
    });
  });

  it.each([
    ["empty", ""],
    ["only blank lines", "\n\n"],
  ])("starts a file that is %s with the block", (_case, current) => {
    expect(appendBlocks(current, [OPEN])).toEqual({
      text: "2026-11-27 open Assets:Qa\n",
      from: 0,
      blocks: [{ startLine: 0, lineCount: 1 }],
    });
  });

  it("keeps one blank line between the blocks of one batch", () => {
    expect(appendBlocks("a\n", [TX, OPEN])).toEqual({
      text: `a\n\n${TX}2026-11-27 open Assets:Qa\n`,
      from: 3,
      blocks: [
        { startLine: 2, lineCount: 3 },
        { startLine: 6, lineCount: 1 },
      ],
    });
  });

  it("keeps a CRLF file CRLF", () => {
    const first = appendBlocks("a\r\n", [OPEN]).text;
    expect(appendBlocks(first, [TX])).toEqual({
      text: `a\r\n\r\n2026-11-27 open Assets:Qa\r\n\r\n${withLineEnding(TX.trimEnd(), "\r\n")}\r\n`,
      from: 34,
      blocks: [{ startLine: 4, lineCount: 3 }],
    });
  });
});
