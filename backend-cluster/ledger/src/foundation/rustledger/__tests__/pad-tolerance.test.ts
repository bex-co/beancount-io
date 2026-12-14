import BigNumber from "bignumber.js";
import type { DirectiveJson } from "@rustledger/wasm";
import { dropPaddingWithinTolerance, padLocator } from "../pad-tolerance";

/**
 * w21/135: rustledger padded a 2.00 gap that a `~ 5.00` balance already
 * accepts, so Assets:Cash read its asserted 100 instead of 98, and the
 * "Unused Pad entry" Beancount reports never appeared.
 */
const SOURCE = `2020-01-01 open Assets:Cash USD
2026-01-31 pad Assets:Cash Equity:Opening-Balances
2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD
`;
const pad: DirectiveJson = {
  type: "pad",
  date: "2026-01-31",
  account: "Assets:Cash",
  source_account: "Equity:Opening-Balances",
};
const balance = (number: string, tolerance?: string): DirectiveJson => ({
  type: "balance",
  date: "2026-02-01",
  account: "Assets:Cash",
  amount: { number, currency: "USD" },
  ...(tolerance ? { tolerance } : {}),
});
const padding = (difference: string): DirectiveJson => ({
  type: "transaction",
  date: "2026-01-31",
  flag: "P",
  narration: `(Padding inserted for Balance of 100.00 USD for difference ${difference} USD)`,
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Cash", units: { number: difference, currency: "USD" } },
    {
      account: "Equity:Opening-Balances",
      units: { number: `-${difference}`, currency: "USD" },
    },
  ],
});
const files = { "main.bean": SOURCE };

describe("dropPaddingWithinTolerance", () => {
  it("drops padding inside an explicit tolerance and reports the pad unused", () => {
    const result = dropPaddingWithinTolerance(
      [pad, balance("100.00", "5.00")],
      [padding("2.00")],
      files,
    );
    expect(result.paddingTransactions).toEqual([]);
    expect(result.errors).toEqual([
      {
        message: "Unused Pad entry",
        code: "E2003",
        phase: "validate",
        hint: null,
        file: "main.bean",
        line: 2,
        column: 1,
        end_line: null,
        end_column: null,
        severity: "error",
      },
    ]);
  });

  // w31-routine/107: the engine dates `2026/01/31` and `2026-1-31` as `2026-01-31`.
  it.each(["2026/01/31", "2026-1-31"])(
    "puts the unused pad on its line when it is dated %s",
    (date) => {
      const written = { "main.bean": SOURCE.replace("2026-01-31", date) };
      const result = dropPaddingWithinTolerance(
        [pad, balance("100.00", "5.00")],
        [padding("2.00")],
        written,
      );
      expect(result.errors.map((e) => [e.file, e.line])).toEqual([
        ["main.bean", 2],
      ]);
    },
  );

  it("keeps padding beyond the tolerance, with the balance it fills", () => {
    const kept = padding("10.00");
    const filled = balance("100.00", "5.00");
    const result = dropPaddingWithinTolerance([pad, filled], [kept], files);
    expect(result).toEqual({
      paddingTransactions: [kept],
      errors: [],
      balances: new Map([[kept, filled]]),
    });
    // The stream's own balance, which pad-at-cost.ts finds by identity.
    expect(result.balances.get(kept)).toBe(filled);
  });

  it("infers the tolerance from the asserted amount's last place", () => {
    // 100.00 tolerates 0.01: a 0.005 gap is not padded, a 0.02 one is.
    expect(
      dropPaddingWithinTolerance(
        [pad, balance("100.00")],
        [padding("0.005")],
        files,
      ).paddingTransactions,
    ).toEqual([]);
    const kept = padding("0.02");
    expect(
      dropPaddingWithinTolerance([pad, balance("100.00")], [kept], files)
        .paddingTransactions,
    ).toEqual([kept]);
    // A whole-number assertion tolerates nothing.
    const whole = padding("0.5");
    expect(
      dropPaddingWithinTolerance([pad, balance("100")], [whole], files)
        .paddingTransactions,
    ).toEqual([whole]);
  });

  // Stock's get_balance_tolerance reads options_map["tolerance_multiplier"],
  // so the inferred half-unit scales with the ledger's option: at 0.0 a 0.01
  // gap on a 2-place assertion pads, while the hardcoded 0.5 dropped it as
  // within 0.01 and reported the pad unused.
  it("pads what stock pads under a zero tolerance_multiplier", () => {
    const kept = padding("0.01");
    const result = dropPaddingWithinTolerance(
      [pad, balance("100.01")],
      [kept],
      files,
      new BigNumber("0.0"),
    );
    expect(result.paddingTransactions).toEqual([kept]);
    expect(result.errors).toEqual([]);
  });

  // At a multiplier of 10 the same gap is within stock's tolerance (0.02 for
  // 3 places): stock inserts no padding and reports the pad unused, while the
  // hardcoded 0.5 kept the engine's padding with no error.
  it("leaves unused the padding stock would not insert under a wide multiplier", () => {
    const result = dropPaddingWithinTolerance(
      [pad, balance("100.005")],
      [padding("0.005")],
      files,
      new BigNumber("10"),
    );
    expect(result.paddingTransactions).toEqual([]);
    expect(result.errors.map((error) => error.message)).toEqual([
      "Unused Pad entry",
    ]);
  });

  // w31-routine/563: E2003 Unused Pad entry must still point at file:line for
  // indented, syntax-recovered, BOM-prefixed, date-glued, and glued-comment pads.
  it.each([
    [
      "space-indented pad after blank line",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          "",
          "  2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 3],
    ],
    [
      "tab-indented pad after blank line",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          "",
          "\t2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 3],
    ],
    [
      "slash-recovered pad",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          "// 2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 2],
    ],
    [
      "tag-recovered pad",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          "#review 2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 2],
    ],
    [
      "option-trailer recovered pad",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          'option "title" "T" 2026-01-31 pad Assets:Cash Equity:Opening-Balances',
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 2],
    ],
    [
      "indented pad directly under a transaction",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          '2026-01-30 * "dropped"',
          "  Assets:Cash  10.00 USD",
          "  2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 4],
    ],
    [
      "pad run onto a posting line",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          '2026-01-30 * "dropped"',
          "  Assets:Cash  10.00 USD 2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 3],
    ],
    [
      "BOM-prefixed pad on line 1",
      {
        "main.bean": [
          "\uFEFF2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2020-01-01 open Assets:Cash USD",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 1],
    ],
    [
      "BOM-prefixed indented pad on line 1",
      {
        "main.bean": [
          "\uFEFF  2026-01-31 pad Assets:Cash Equity:Opening-Balances",
          "2020-01-01 open Assets:Cash USD",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 1],
    ],
    [
      "BOM-prefixed pad in included file",
      {
        "main.bean": [
          'include "pad.bean"',
          "2020-01-01 open Assets:Cash USD",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
        "pad.bean":
          "\uFEFF2026-01-31 pad Assets:Cash Equity:Opening-Balances\n",
      },
      ["pad.bean", 1],
    ],
    [
      "date glued to pad keyword",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          "2026-01-31pad Assets:Cash Equity:Opening-Balances",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 2],
    ],
    [
      "comment glued to source account",
      {
        "main.bean": [
          "2020-01-01 open Assets:Cash USD",
          "2026-01-31 pad Assets:Cash Equity:Opening-Balances;note",
          "2026-02-01 balance Assets:Cash 100.00 ~ 5.00 USD",
          "",
        ].join("\n"),
      },
      ["main.bean", 2],
    ],
  ])(
    "locates E2003 Unused Pad entry for %s (w31-routine/563)",
    (_, written, expected) => {
      const result = dropPaddingWithinTolerance(
        [pad, balance("100.00", "5.00")],
        [padding("2.00")],
        written,
      );
      expect(result.paddingTransactions).toEqual([]);
      expect(result.errors.map((e) => [e.code, e.file, e.line])).toEqual([
        ["E2003", ...expected],
      ]);
    },
  );

  it("ignores pad-like text inside comments, strings, or directives dropped above a refused line (w31-routine/563)", () => {
    const written = {
      "main.bean": [
        "; 2026-01-31 pad Assets:Cash Equity:Opening-Balances",
        '2026-01-01 note Assets:Cash "multiline',
        "2026-01-31 pad Assets:Cash Equity:Opening-Balances",
        'end"',
        "2026-01-31 pad Assets:Cash Equity:Opening-Balances",
        "remember to check",
        "  2026-01-31 pad Assets:Cash Equity:Opening-Balances",
        "",
      ].join("\n"),
    };
    const locate = padLocator(written, undefined, "main.bean");
    expect(locate(pad)).toEqual(["main.bean", 7]);
    expect(locate(pad)).toEqual([null, null]);
  });
});
