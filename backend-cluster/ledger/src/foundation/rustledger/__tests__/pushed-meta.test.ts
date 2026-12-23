import type { DirectiveJson } from "@rustledger/wasm";
import {
  mayHoldPushedMetaPastTransactions,
  readPushedMetaAsStock,
  sourceMayShadowPushedMeta,
  sourcePushesMeta,
  withoutMetaStacks,
} from "../pushed-meta";

/**
 * w31-routine/028: inside `pushmeta qa-c: "pushed"`, an entry that writes `qa-c: "own"`
 * keeps `"own"` in Beancount; rustledger 0.24 let the push win. The engine's
 * two parses are scripted here (WASM-free); `yarn verify:rustledger` runs the
 * same fixture through the live engine.
 */
const coffee = (
  payee: string,
  meta?: Record<string, string>,
  date = "2026-09-26",
): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  payee,
  narration: "coffee",
  tags: [],
  links: [],
  ...(meta === undefined ? {} : { meta }),
  postings: [
    {
      account: "Expenses:Food:Coffee",
      units: { number: "1.00", currency: "USD" },
    },
    { account: "Assets:Cash" },
  ],
});

const FIXTURE = [
  'pushmeta qa-c: "pushed"',
  '2026-09-26 * "PAYEE-C1" "own key"',
  '  qa-c: "own"',
  "  Expenses:Food:Coffee   1.00 USD",
  "  Assets:Cash",
  "popmeta qa-c:",
  "",
].join("\n");

describe("sourceMayShadowPushedMeta", () => {
  it("sees an entry writing a key its file pushes", () => {
    expect(sourceMayShadowPushedMeta({ "main.bean": FIXTURE })).toBe(true);
  });

  it("ignores a push no line of its file writes", () => {
    const pushedOnly = FIXTURE.replace('  qa-c: "own"\n', "");
    expect(sourceMayShadowPushedMeta({ "main.bean": pushedOnly })).toBe(false);
    expect(
      sourceMayShadowPushedMeta({
        "main.bean": pushedOnly,
        "other.bean": '2026-09-26 * "x"\n  qa-c: "own"\n',
      }),
    ).toBe(false);
  });

  it("ignores a file without pushmeta", () => {
    expect(
      sourceMayShadowPushedMeta({
        "main.bean": '2026-09-26 * "x"\n  qa-c: "own"\n',
      }),
    ).toBe(false);
  });

  it.each([
    ["recovered // pushmeta", '// pushmeta qa-c: "pushed"'],
    ["recovered #tag pushmeta", '#review pushmeta qa-c: "pushed"'],
    ["recovered option trailer", 'option "title" "T" pushmeta qa-c: "pushed"'],
    ["indented pushmeta", '  pushmeta qa-c: "pushed"'],
    ["BOM-prefixed pushmeta", '\uFEFFpushmeta qa-c: "pushed"'],
    ["BOM + indented pushmeta", '\uFEFF  pushmeta qa-c: "pushed"'],
  ])("sees shadowing under %s (w31-routine/562)", (_, pushLine) => {
    const source = [
      pushLine,
      '2026-09-26 * "PAYEE-C1" "own key"',
      '  qa-c: "own"',
      "  Expenses:Food:Coffee   1.00 USD",
      "  Assets:Cash",
      "popmeta qa-c:",
      "",
    ].join("\n");
    expect(sourceMayShadowPushedMeta({ "main.bean": source })).toBe(true);
    expect(
      sourceMayShadowPushedMeta({
        "main.bean": source.replace('  qa-c: "own"\n', ""),
      }),
    ).toBe(false);
  });

  it("ignores a pushmeta inside a multiline string or dropped before another declaration (w31-routine/562)", () => {
    const inString = [
      '2026-09-26 * "PAYEE" "first',
      "pushmeta qa-c: 1",
      '  pushmeta qa-c: \\"pushed\\"',
      '// pushmeta qa-c: \\"pushed\\"',
      'last"',
      '  qa-c: "own"',
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(sourceMayShadowPushedMeta({ "main.bean": inString })).toBe(false);

    const dropped = [
      'pushmeta qa-c: "pushed" option "title" "T"',
      '2026-09-26 * "PAYEE"',
      '  qa-c: "own"',
      "  Assets:Cash",
      "",
    ].join("\n");
    expect(sourceMayShadowPushedMeta({ "main.bean": dropped })).toBe(false);
  });
});

describe("withoutMetaStacks", () => {
  it("blanks pushmeta and popmeta line for line and keeps everything else", () => {
    const source = [
      "pushtag #trip",
      'pushmeta qa-c: "pushed" ; why',
      '2026-09-26 * "PAYEE-C1"',
      '  qa-c: "own"',
      "  Assets:Cash",
      "popmeta qa-c:",
      "poptag #trip",
      "",
    ].join("\r\n");
    const blanked = withoutMetaStacks({ "main.bean": source })["main.bean"];
    expect(blanked.split("\n")).toEqual([
      "pushtag #trip\r",
      "",
      '2026-09-26 * "PAYEE-C1"\r',
      '  qa-c: "own"\r',
      "  Assets:Cash\r",
      "",
      "poptag #trip\r",
      "",
    ]);
  });

  it("leaves a pushmeta line inside a string, and a file without stacks, as they are", () => {
    const narration = '2026-09-26 * "PAYEE" "first\npushmeta qa-c: 1\nlast"\n';
    const files = {
      "main.bean": narration,
      "plain.bean": '2026-09-26 * "PAYEE"\n  qa-c: "own"\n  Assets:Cash\n',
    };
    const blanked = withoutMetaStacks(files);
    expect(blanked["main.bean"]).toBe(narration);
    expect(blanked["plain.bean"]).toBe(files["plain.bean"]);
  });

  it("blanks recovered, indented, and BOM-prefixed stacks line for line (w31-routine/562)", () => {
    const source = [
      '\uFEFFpushmeta qa-bom: "pushed"',
      '// pushmeta qa-recov: "pushed"',
      '#review pushmeta qa-tag: "pushed"',
      'option "title" "T" pushmeta qa-opt: "pushed"',
      '  pushmeta qa-indent: "line1',
      'line2"',
      '2026-09-26 * "PAYEE-C1"',
      '  qa-bom: "own"',
      "  Assets:Cash",
      "// popmeta qa-recov:",
      "  popmeta qa-indent:",
      "",
    ].join("\n");
    const blanked = withoutMetaStacks({ "main.bean": source })["main.bean"];
    expect(blanked.split("\n")).toEqual([
      "",
      "",
      "",
      "",
      "",
      "",
      '2026-09-26 * "PAYEE-C1"',
      '  qa-bom: "own"',
      "  Assets:Cash",
      "",
      "",
      "",
    ]);
  });

  it("keeps an indented directive right after pushmeta instead of swallowing it (w31-routine/562)", () => {
    const source = [
      'pushmeta qa-c: "pushed"',
      '  2026-09-26 note Assets:Cash "indented"',
      "popmeta qa-c:",
      "",
    ].join("\n");
    expect(
      withoutMetaStacks({ "main.bean": source })["main.bean"].split("\n"),
    ).toEqual([
      "",
      // Read as stock reads it past its INDENT error, columns kept (w6/m14).
      '2026-09-26   note Assets:Cash "indented"',
      "",
      "",
    ]);
  });

  it("keeps directives dropped by an indented or refused-start pushmeta blanked (w31-routine/562)", () => {
    const indentedInTxn = [
      '2026-09-26 * "dropped"',
      "  Expenses:Food 1.00 USD",
      "  Assets:Cash -1.00 USD",
      '  pushmeta qa-c: "pushed"',
      '2026-09-26 * "kept"',
      '  qa-c: "own"',
      "  Expenses:Food 1.00 USD",
      "  Assets:Cash -1.00 USD",
      "popmeta qa-c:",
      "",
    ].join("\n");
    const blankedIndented = withoutMetaStacks({ "main.bean": indentedInTxn })[
      "main.bean"
    ].split("\n");
    expect(
      blankedIndented.slice(0, 4).every((line) => line.trim() === ""),
    ).toBe(true);
    expect(blankedIndented.slice(4)).toEqual([
      '2026-09-26 * "kept"',
      '  qa-c: "own"',
      "  Expenses:Food 1.00 USD",
      "  Assets:Cash -1.00 USD",
      "",
      "",
    ]);

    const aboveRefused = [
      '2026-09-26 * "dropped"',
      "  Expenses:Food 1.00 USD",
      "  Assets:Cash -1.00 USD",
      'x pushmeta qa-c: "pushed"',
      '2026-09-26 * "kept"',
      '  qa-c: "own"',
      "  Expenses:Food 1.00 USD",
      "  Assets:Cash -1.00 USD",
      "popmeta qa-c:",
      "",
    ].join("\n");
    const blankedAbove = withoutMetaStacks({ "main.bean": aboveRefused })[
      "main.bean"
    ].split("\n");
    expect(blankedAbove.slice(0, 4)).toEqual(["", "", "", ""]);
    expect(blankedAbove.slice(4)).toEqual([
      '2026-09-26 * "kept"',
      '  qa-c: "own"',
      "  Expenses:Food 1.00 USD",
      "  Assets:Cash -1.00 USD",
      "",
      "",
    ]);
  });
});

describe("readPushedMetaAsStock on transactions", () => {
  it("gives an entry back the key it writes and keeps a pushed key it does not", () => {
    const own = coffee("PAYEE-C1", { "qa-c": "pushed", "qa-x": "pushed" });
    const bare = coffee("PAYEE-C2", { "qa-c": "pushed" }, "2026-09-27");
    readPushedMetaAsStock(
      [own, bare],
      [
        coffee("PAYEE-C1", { "qa-c": "own" }),
        coffee("PAYEE-C2", undefined, "2026-09-27"),
      ],
    );
    expect(own.meta).toEqual({ "qa-c": "own", "qa-x": "pushed" });
    expect(Object.keys(own.meta ?? {})).toEqual(["qa-c", "qa-x"]);
    expect(bare.meta).toEqual({ "qa-c": "pushed" });
  });

  it("matches identical entries by their order, as their entry IDs do", () => {
    const first = coffee("SAME", { "qa-c": "pushed" });
    const second = coffee("SAME", { "qa-c": "pushed" });
    readPushedMetaAsStock(
      [first, second],
      [coffee("SAME"), coffee("SAME", { "qa-c": "second" })],
    );
    expect(first.meta).toEqual({ "qa-c": "pushed" });
    expect(second.meta).toEqual({ "qa-c": "second" });
  });

  it("changes nothing when the parses agree", () => {
    const entry = coffee("PAYEE-C1", { "qa-c": "own" });
    const meta = entry.meta;
    readPushedMetaAsStock([entry], [coffee("PAYEE-C1", { "qa-c": "own" })]);
    expect(entry.meta).toBe(meta);
    expect(entry.meta).toEqual({ "qa-c": "own" });
  });
});

/**
 * w31-routine/370: Beancount's grammar gives the `pushmeta` stack to transactions
 * alone; rustledger 0.24 gives it to every directive in the scope.
 */
const note = (
  comment: string,
  meta?: Record<string, string>,
): DirectiveJson => ({
  type: "note",
  date: "2026-08-30",
  account: "Assets:Cash",
  comment,
  ...(meta === undefined ? {} : { meta }),
});

describe("readPushedMetaAsStock on other directives", () => {
  it("keeps only the keys a note writes itself, with its own values", () => {
    const bare = note("called the bank", { stmt: "2026-08" });
    const own = note("own key", { stmt: "2026-08", memo: "own" });
    const payment = coffee("LANDLORD", { stmt: "2026-08" });
    expect(
      readPushedMetaAsStock(
        [payment, bare, own],
        [
          coffee("LANDLORD"),
          note("called the bank"),
          note("own key", { stmt: "own", memo: "own" }),
        ],
      ),
    ).toBe(true);
    expect(payment.meta).toEqual({ stmt: "2026-08" });
    // Empty metadata is an absent field, as on the engine's wire.
    expect(bare).not.toHaveProperty("meta");
    expect(own.meta).toEqual({ stmt: "own", memo: "own" });
  });

  it("reports no loss when the directives carry only what they write", () => {
    const own = note("own key", { stmt: "own" });
    expect(
      readPushedMetaAsStock([own], [note("own key", { stmt: "own" })]),
    ).toBe(false);
    expect(own.meta).toEqual({ stmt: "own" });
  });

  it("leaves a directive the unpushed parse does not hold", () => {
    const stray = note("only in one parse", { stmt: "2026-08" });
    expect(readPushedMetaAsStock([stray], [])).toBe(false);
    expect(stray.meta).toEqual({ stmt: "2026-08" });
  });
});

describe("mayHoldPushedMetaPastTransactions", () => {
  const SCOPED = { "main.bean": 'pushmeta stmt: "2026-08"\n' };

  it("sees a pushed key on a directive other than a transaction", () => {
    expect(
      mayHoldPushedMetaPastTransactions(
        [note("n", { stmt: "2026-08" })],
        SCOPED,
      ),
    ).toBe(true);
  });

  it("ignores a pushed key on a transaction, and a key nothing pushes", () => {
    expect(
      mayHoldPushedMetaPastTransactions(
        [coffee("LANDLORD", { stmt: "2026-08" }), note("n", { memo: "x" })],
        SCOPED,
      ),
    ).toBe(false);
    expect(
      mayHoldPushedMetaPastTransactions([note("n", { stmt: "own" })], {
        "main.bean": '2026-08-30 note Assets:Cash "n"\n  stmt: "own"\n',
      }),
    ).toBe(false);
  });

  it.each([
    ["recovered // pushmeta", '// pushmeta stmt: "2026-08"\n'],
    ["recovered #tag pushmeta", '#review pushmeta stmt: "2026-08"\n'],
    [
      "recovered option trailer",
      'option "title" "T" pushmeta stmt: "2026-08"\n',
    ],
    ["indented pushmeta", '  pushmeta stmt: "2026-08"\n'],
    ["BOM-prefixed pushmeta", '\uFEFFpushmeta stmt: "2026-08"\n'],
  ])("sees a pushed key from %s on a note (w31-routine/562)", (_, source) => {
    expect(
      mayHoldPushedMetaPastTransactions([note("n", { stmt: "2026-08" })], {
        "main.bean": source,
      }),
    ).toBe(true);
  });
});

describe("sourcePushesMeta", () => {
  it("sees a pushmeta line in any file, and nothing else", () => {
    expect(
      sourcePushesMeta({ "a.bean": "", "b.bean": 'pushmeta k: "v"\n' }),
    ).toBe(true);
    expect(
      sourcePushesMeta({
        "a.bean": 'popmeta k:\n  pushmeta: "key"\n; pushmeta k: "v"\n',
      }),
    ).toBe(false);
  });

  it.each([
    ["recovered // pushmeta", '// pushmeta kk: "v"\n'],
    ["recovered #tag pushmeta", '#review pushmeta kk: "v"\n'],
    ["recovered option trailer", 'option "title" "T" pushmeta kk: "v"\n'],
    ["indented pushmeta", '  pushmeta kk: "v"\n'],
    ["tab-indented pushmeta", '\tpushmeta kk: "v"\n'],
    ["BOM-prefixed pushmeta", '\uFEFFpushmeta kk: "v"\n'],
    ["BOM + indented pushmeta", '\uFEFF  pushmeta kk: "v"\n'],
  ])("sees %s (w31-routine/562)", (_, source) => {
    expect(sourcePushesMeta({ "a.bean": source })).toBe(true);
  });

  it("ignores skipped lines, comments, and multiline strings holding pushmeta (w31-routine/562)", () => {
    expect(
      sourcePushesMeta({
        "a.bean": [
          '* pushmeta kk: "v"',
          '# pushmeta kk: "v"',
          '  ; pushmeta kk: "v"',
          '2026-09-26 * "PAYEE" "first',
          "  pushmeta kk: 1",
          '// pushmeta kk: \\"v\\"',
          'last"',
          "",
        ].join("\n"),
      }),
    ).toBe(false);
  });
});
