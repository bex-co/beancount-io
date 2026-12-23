import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import type { ClosingPosting } from "../check-closing";
import { duplicateBalanceErrors } from "../duplicate-balances";

// w31-routine/193: Beancount allows one balance figure per account, currency and day;
// rustledger 0.24.0 has no such rule. The answers are bean-check 3.2.3's.

const balance = (
  number: string,
  date = "2026-11-03",
  account = "Assets:Cash",
): DirectiveJson => ({
  type: "balance",
  date,
  account,
  amount: { number, currency: "USD" },
});

const close = (date = "2026-11-05"): DirectiveJson => ({
  type: "close",
  date,
  account: "Assets:Cash",
});

const FUND = [
  "2026-11-01 open Assets:Cash USD",
  "2026-11-01 open Equity:Opening USD",
  "",
  '2026-11-02 * "fund"',
  "  Assets:Cash  100.04 USD",
  "  Equity:Opening",
  "",
];

/** Each error as `file:line`, after checking it is stock's error. */
function placed(
  directives: DirectiveJson[],
  files: FileMap,
  closing: ClosingPosting[] = [],
): string[] {
  return duplicateBalanceErrors(directives, files, "main.bean", closing).map(
    (error) => {
      expect(error).toMatchObject({
        message: "Duplicate balance assertion with different amounts",
        code: "DUPLICATE_BALANCE",
        phase: "validate",
        severity: "error",
      });
      return `${error.file}:${error.line}`;
    },
  );
}

const main = (...lines: string[]): FileMap => ({
  "main.bean": [...FUND, ...lines, ""].join("\n"),
});

describe("duplicateBalanceErrors", () => {
  it("reports the later of two figures for one day, though each passes", () => {
    expect(
      placed(
        [balance("100.0"), balance("100.04")],
        main(
          "2026-11-03 balance Assets:Cash  100.0 USD",
          "2026-11-03 balance Assets:Cash  100.04 USD",
        ),
      ),
    ).toEqual(["main.bean:9"]);
  });

  it("compares the amounts as decimals, not the tolerances", () => {
    expect(
      placed(
        [balance("100"), balance("100.00")],
        main(
          "2026-11-03 balance Assets:Cash  100 USD",
          "2026-11-03 balance Assets:Cash  100.00 ~ 0.05 USD",
        ),
      ),
    ).toEqual([]);
    expect(
      placed(
        [balance("100.00"), balance("100.03")],
        main(
          "2026-11-03 balance Assets:Cash  100.00 ~ 0.05 USD ; statement",
          "2026/11/03 balance Assets:Cash  (100 + 0.03) USD",
        ),
      ),
    ).toEqual(["main.bean:9"]);
  });

  it("compares each later figure with the first, not the one before it", () => {
    expect(
      placed(
        [balance("100"), balance("99"), balance("100.000"), balance("98")],
        main(
          "2026-11-03 balance Assets:Cash  100 USD",
          "2026-11-03 balance Assets:Cash  99 USD",
          "2026-11-03 balance Assets:Cash  100.000 USD",
          "2026-11-03 balance Assets:Cash  98 USD",
        ),
      ),
    ).toEqual(["main.bean:9", "main.bean:11"]);
  });

  // Stock's parser reads the declaration on an indented line past
  // `unexpected INDENT` when no dated directive holds it (a blank line, a
  // statement, a comment or a refused line closes the one above), and the
  // engine keeps it as a directive past its own column-0 error — so an
  // indented figure counts toward the day's one figure, as a column-0 one
  // does.
  // The engine's own finding is left to this check, which read a currency only
  // with a capital right after its slash (w6/m14).
  it.each(["/6E", "/6JZ26", "/ESZ26", "V"])(
    "reads two figures in %s",
    (currency) => {
      const figure = (number: string) => ({
        ...balance(number),
        amount: { number, currency },
      });
      expect(
        placed(
          [figure("2"), figure("3")],
          main(
            `2026-11-03 balance Assets:Cash  2 ${currency}`,
            `2026-11-03 balance Assets:Cash  3 ${currency}`,
          ),
        ),
      ).toEqual(["main.bean:9"]);
    },
  );

  it("counts an indented figure no dated directive holds", () => {
    expect(
      placed(
        [balance("100"), balance("100.04")],
        main(
          "",
          "  2026-11-03 balance Assets:Cash  100 USD",
          "2026-11-03 balance Assets:Cash  100.04 USD",
        ),
      ),
    ).toEqual(["main.bean:10"]);
  });

  it("keeps other accounts, currencies and days apart", () => {
    expect(
      placed(
        [
          balance("1"),
          balance("2", "2026-11-04"),
          balance("3", undefined, "Assets:Bank"),
        ],
        main(
          "2026-11-03 balance Assets:Cash  1 USD",
          "2026-11-04 balance Assets:Cash  2 USD",
          "2026-11-03 balance Assets:Bank  3 USD",
        ),
      ),
    ).toEqual([]);
  });

  it("orders a day's balances by line alone, then by stock's load order", () => {
    const included = {
      "main.bean": [
        'include "inc.bean"',
        ...FUND,
        "2026-11-03 balance Assets:Cash  100.04 USD",
        "",
      ].join("\n"),
      "inc.bean": "2026-11-03 balance Assets:Cash  100.0 USD\n",
    };
    // inc.bean's line 1 sorts before main.bean's line 9.
    expect(placed([balance("100.04"), balance("100.0")], included)).toEqual([
      "main.bean:9",
    ]);
    const sameLine = {
      "main.bean":
        'include "inc.bean"\n2026-11-03 balance Assets:Cash  100.0 USD\n',
      "inc.bean": "\n2026-11-03 balance Assets:Cash  100.04 USD\n",
    };
    expect(placed([balance("100.0"), balance("100.04")], sameLine)).toEqual([
      "inc.bean:2",
    ]);
  });

  describe("with check_drained's zero balance the day after a close", () => {
    const drained = (...lines: string[]) => ({
      "main.bean": [
        'plugin "beancount.plugins.check_drained"',
        ...FUND,
        ...lines,
        "",
      ].join("\n"),
    });
    const stream = [
      close(),
      balance("0.004", "2026-11-06"),
      balance("0", "2026-11-06"),
    ];

    it("reports a written balance below the close", () => {
      expect(
        placed(
          stream,
          drained(
            "2026-11-05 close Assets:Cash",
            "2026-11-06 balance Assets:Cash  0.004 USD",
          ),
        ),
      ).toEqual(["main.bean:10"]);
    });

    it("finds the close the day before a pre-100 balance", () => {
      // The day before was built with Date.UTC, which reads years
      // 0001-0099 as 1901-1999: the close on 0050-03-01 was looked up
      // under 1950-03-01, so the drained zero went uncounted and the
      // written figure below it passed.
      expect(
        placed(
          [
            close("0050-03-01"),
            balance("0.004", "0050-03-02"),
            balance("0", "0050-03-02"),
          ],
          drained(
            "0050-03-01 close Assets:Cash",
            "0050-03-02 balance Assets:Cash  0.004 USD",
          ),
        ),
      ).toEqual(["main.bean:10"]);
    });

    it("reports the zero balance on the close's line when the written one is above it", () => {
      expect(
        placed(
          stream,
          drained(
            "2026-11-06 balance Assets:Cash  0.004 USD",
            "",
            "2026-11-05 close Assets:Cash",
          ),
        ),
      ).toEqual(["main.bean:11"]);
    });

    it("counts none where stock adds none: a balance on the close date (w31-routine/158)", () => {
      expect(
        placed(
          [balance("0.004", "2026-11-05"), close(), ...stream.slice(1)],
          drained(
            "2026-11-05 balance Assets:Cash  0.004 USD",
            "2026-11-05 close Assets:Cash",
            "2026-11-06 balance Assets:Cash  0.004 USD",
          ),
        ),
      ).toEqual([]);
    });

    it("counts none without the plugin", () => {
      expect(
        placed(
          stream,
          main(
            "2026-11-05 close Assets:Cash",
            "2026-11-06 balance Assets:Cash  0.004 USD",
          ),
        ),
      ).toEqual([]);
    });
  });

  it("counts check_closing's zero balance, which sorts first (line 0)", () => {
    const files = {
      "main.bean": [
        'plugin "beancount.plugins.check_closing"',
        ...FUND,
        "2026-11-06 balance Assets:Cash  0.004 USD",
        "",
      ].join("\n"),
    };
    const stream = [balance("0.004", "2026-11-06"), balance("0", "2026-11-06")];
    const marked = [
      { date: "2026-11-05", account: "Assets:Cash", currency: "USD" },
    ];
    expect(placed(stream, files, marked)).toEqual(["main.bean:9"]);
  });

  it("reports nothing it cannot account for in the source", () => {
    // An amount it cannot read, and a stock syntax error.
    expect(
      placed(
        [balance("100"), balance("100.04")],
        main(
          "2026-11-03 balance Assets:Cash  100 USD ~ 0.05 USD",
          "2026-11-03 balance Assets:Cash  100.04 USD",
        ),
      ),
    ).toEqual([]);
    // A plugin's balance with no close or marked posting behind it.
    expect(
      placed(
        [balance("100.04"), balance("0")],
        main("2026-11-03 balance Assets:Cash  100.04 USD"),
      ),
    ).toEqual([]);
  });
});
