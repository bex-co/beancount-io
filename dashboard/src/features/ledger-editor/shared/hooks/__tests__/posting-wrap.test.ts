import type * as monaco from "monaco-editor";
import { describe, expect, it } from "vitest";
import { choosePostingWrap, readPostingColumns } from "../posting-wrap";

const columns = (lines: string[]) =>
  readPostingColumns(
    {
      getVisibleColumnFromPosition: ({ column }: { column: number }) => column,
    } as monaco.editor.IStandaloneCodeEditor,
    lines,
  );

describe("posting wrap columns", () => {
  it("starts the continuation before a number at the file's currency column", () => {
    const postings = columns(["  Assets:Cash".padEnd(43) + "12.34 USD"]);
    expect(choosePostingWrap(49, postings, 2)).toEqual({
      wordWrap: "bounded",
      wordWrapColumn: 42,
      wrappingIndent: "deepIndent",
    });
    expect(choosePostingWrap(52, postings, 2).wordWrap).toBe("on");
  });

  it("checks the full amount, including an expression and a long currency", () => {
    const text = "  ! Assets:Bank  -(12.34 + 0.10) LONGCOIN @ 1 USD";
    const amount = "-(12.34 + 0.10)";
    const end = text.indexOf("LONGCOIN") + "LONGCOIN".length;
    expect(columns([text])).toEqual([
      expect.objectContaining({
        indent: 2,
        amountStart: text.indexOf(amount),
        numberEnd: text.indexOf(amount) + amount.length,
        currencyEnd: end,
      }),
    ]);
  });

  it("ignores text in a multiline narration, a comment or metadata", () => {
    expect(
      columns([
        '2026-01-01 * "Narration starts here',
        "  Assets:Cash   12.34 USD",
        'Narration ends here"',
        "  ; Assets:Cash   12.34 USD",
        "  rate: 12.34 USD",
      ]),
    ).toEqual([]);
  });
});
