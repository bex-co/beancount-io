import type { BeancountError } from "@rustledger/wasm";
import { withoutParseRefusedDirectives } from "../parse-refused-directives";

/**
 * w31/255: a dated directive the engine raised a parse error on a line of is
 * handed to it blank, as stock's parser drops it. The engine's errors are
 * stubbed here; `verify:rustledger` runs the live engine.
 */
const refused = (
  line: number,
  file = "main.bean",
  code = "P0012",
): BeancountError => ({
  message: "parse error: unexpected input",
  code,
  phase: "parse",
  hint: null,
  file,
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const LEDGER = [
  "2026-01-01 open Assets:Cash USD", // 1
  "2026-01-01 open Expenses:Food", // 2
  "", // 3
  '2026-02-01 * "probe"', // 4
  "  source: bank", // 5
  "  Expenses:Food  10.00 USD", // 6
  "  Assets:Cash  -10.00 USD", // 7
  "", // 8
  "2026-02-02 balance Assets:Cash  90.00 USD", // 9
  "",
].join("\n");

const blank = (text: string, from: number, to: number) =>
  text
    .split("\n")
    .map((line, at) => (at + 1 >= from && at + 1 <= to ? "" : line))
    .join("\n");

describe("withoutParseRefusedDirectives", () => {
  it("blanks a transaction the engine refused a body line of, its line breaks kept", () => {
    const files = { "main.bean": LEDGER };
    const out = withoutParseRefusedDirectives(files, [refused(5)]);
    expect(out["main.bean"]).toBe(blank(LEDGER, 4, 7));
    expect(out["main.bean"]!.split("\n")).toHaveLength(
      LEDGER.split("\n").length,
    );
    expect(files["main.bean"]).toBe(LEDGER);
  });

  it.each([4, 6, 7])(
    "blanks it for a refused line %i, the header included",
    (line) => {
      expect(
        withoutParseRefusedDirectives({ "main.bean": LEDGER }, [refused(line)])[
          "main.bean"
        ],
      ).toBe(blank(LEDGER, 4, 7));
    },
  );

  it("blanks any dated directive, an open with a refused metadata line too", () => {
    const text = [
      "2026-01-01 open Assets:Cash USD",
      "  source: bank",
      "2026-01-01 open Expenses:Food",
      "",
    ].join("\n");
    expect(
      withoutParseRefusedDirectives({ "main.bean": text }, [refused(2)])[
        "main.bean"
      ],
    ).toBe(blank(text, 1, 2));
  });

  it("leaves the files as they are when no refused line is a dated directive's", () => {
    const text = [
      'option "title" "x"',
      "stray text at column one",
      "",
      "  an indented line no directive holds",
      "2026-01-01 open Assets:Cash USD",
      "",
    ].join("\n");
    const files = { "main.bean": text };
    expect(
      withoutParseRefusedDirectives(files, [
        refused(1),
        refused(2),
        refused(4),
      ]),
    ).toBe(files);
    expect(withoutParseRefusedDirectives(files, [])).toBe(files);
  });

  it("reads only located parse errors of a file it holds", () => {
    const files = { "main.bean": LEDGER };
    expect(
      withoutParseRefusedDirectives(files, [
        refused(5, "main.bean", "E1001"),
        refused(5, "other.bean"),
        { ...refused(5), file: null },
        { ...refused(5), line: null },
      ]),
    ).toBe(files);
  });

  it("blanks the directive in the included file the error names, and no other", () => {
    const files = { "main.bean": LEDGER, "txns.bean": LEDGER };
    const out = withoutParseRefusedDirectives(files, [refused(5, "txns.bean")]);
    expect(out["main.bean"]).toBe(LEDGER);
    expect(out["txns.bean"]).toBe(blank(LEDGER, 4, 7));
  });

  it("blanks every directive that holds a refused line, and only those", () => {
    const text = [
      '2026-02-01 * "a"',
      "  hello world",
      "  Assets:Cash  -1 USD",
      "  Expenses:Food",
      '2026-02-01 * "b"',
      "  Assets:Cash  -1 USD",
      "  Expenses:Food",
      '2026-02-01 * "c"',
      "  Assets:Cash  -1 USD",
      "  Expenses:Food  1 usd",
      "",
    ].join("\n");
    expect(
      withoutParseRefusedDirectives({ "main.bean": text }, [
        refused(2),
        refused(10),
      ])["main.bean"],
    ).toBe(blank(blank(text, 1, 4), 8, 10));
  });

  it("keeps a transaction whose only refused line is a flag written against its account, which stock reads (w31/256)", () => {
    const text = [
      '2026-02-01 * "probe"',
      "  Expenses:Food  10.00 USD",
      "  !Assets:Cash  -10.00 USD",
      "",
      '2026-02-01 * "probe"',
      "  ?Expenses:Food  10.00 USD",
      "  source: bank",
      "  Assets:Cash  -10.00 USD",
      "",
    ].join("\n");
    expect(
      withoutParseRefusedDirectives({ "main.bean": text }, [
        refused(3),
        refused(6),
        refused(7),
      ])["main.bean"],
    ).toBe(blank(text, 5, 8));
  });
});
