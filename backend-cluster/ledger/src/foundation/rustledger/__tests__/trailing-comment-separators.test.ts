import { validateManagedPriceText } from "@/foundation/managed-prices/managed-price-feed";
import { addIncludes } from "@/features/ledger/utils/routed-includes";
import {
  aggregateOperatingCurrencies,
  deriveBeancountOptions,
} from "../beancount-options";
import { withStockClosingMarkers } from "../check-closing";
import {
  scanInferredToleranceDefaults,
  scanToleranceMultiplier,
} from "../tolerance-options";

/**
 * w31-routine/402: a line scanner without the `m` flag reads one line, but its `.`
 * stopped at U+2028 and U+2029, so a live line whose trailing comment held
 * one matched no `(?:;.*)?$` or `(.*)$` and was read as absent. Stock's
 * lexer runs the comment to the `\n`, and bean-check 3.2.3 applies each line
 * below: `option "name_assets" "Activos"` so commented left the options
 * endpoint answering `Assets`, and a `closing: "yes"` so commented was no
 * closing posting, so `check_closing`'s balance failure went unheard. Each
 * scanner reads the line with the separator in its comment as with a space
 * there; with the whole line commented out it reads something else, so each
 * probe reads what it is meant to. U+0085 never stopped `.` and stays so.
 */
const SEPARATORS = [
  ["U+2028", "\u2028"],
  ["U+2029", "\u2029"],
  ["U+0085", "\u0085"],
] as const;

/** `line` with a trailing comment holding `char`, or, for `null`, the line commented out. */
const commented = (line: string, char: string | null) =>
  char === null ? `; ${line}` : `${line} ; note${char}more`;

/** Each scanner, what it reads of its line so commented, and what it reads of the line live. */
const SCANNERS: Array<
  [name: string, read: (char: string | null) => unknown, live: unknown]
> = [
  [
    "the options endpoint's root name (beancount-options OPTION_LINE_RE)",
    (char) =>
      deriveBeancountOptions({
        title: null,
        operatingCurrencies: [],
        source: `${commented('option "name_assets" "Activos"', char)}\n`,
      }).name_assets,
    "Activos",
  ],
  [
    "an included file's operating currency (beancount-options OPTION_LINE_RE)",
    (char) =>
      aggregateOperatingCurrencies(
        [],
        {
          "main.bean": 'include "other.bean"\n',
          "other.bean": `${commented('option "operating_currency" "EUR"', char)}\n`,
        },
        "main.bean",
      ),
    ["EUR"],
  ],
  [
    "a closing posting check_closing checks (check-closing CLOSING_LINE)",
    (char) =>
      withStockClosingMarkers(
        {
          "main.bean": [
            'plugin "beancount.plugins.check_closing"',
            '2024-01-02 * "pay"',
            "  Liabilities:Loan  50 USD",
            commented('    closing: "yes"', char),
            "  Assets:Cash  -50 USD",
            "",
          ].join("\n"),
        },
        "main.bean",
      )["main.bean"]!.split("\n")[3],
    "    closing: TRUE",
  ],
  [
    "inferred_tolerance_default (tolerance-options)",
    (char) =>
      [
        ...scanInferredToleranceDefaults([
          commented('option "inferred_tolerance_default" "USD:0.5"', char),
        ]),
      ].map(([currency, tolerance]) => `${currency} ${tolerance.toFixed()}`),
    ["USD 0.5"],
  ],
  [
    "tolerance_multiplier (tolerance-options lineOption)",
    (char) =>
      scanToleranceMultiplier([
        commented('option "tolerance_multiplier" "0.7"', char),
      ]).toFixed(),
    "0.7",
  ],
  [
    "a managed feed's price (managed-price-feed PRICE_RE)",
    (char) =>
      validateManagedPriceText(
        `${commented("2026-01-02 price BTC 50000 USD", char)}\n`,
      ).ok,
    true,
  ],
  [
    "where a routed include goes (routed-includes INCLUDE_LINE_RE)",
    (char) =>
      addIncludes(
        [
          commented('include "a.bean"', char),
          "2026-01-01 open Assets:Cash USD",
          "",
        ].join("\n"),
        ["b.bean"],
      )
        .split("\n")
        .indexOf('include "b.bean"'),
    1,
  ],
];

describe("a trailing comment that holds a separator (w31-routine/402)", () => {
  describe.each(SCANNERS)("%s", (_name, read, live) => {
    it("reads the line with a space in its comment", () => {
      expect(read(" ")).toEqual(live);
    });

    it("reads no line once it is commented out", () => {
      expect(read(null)).not.toEqual(live);
    });

    it.each(SEPARATORS)(
      "reads the line when its comment holds %s",
      (_, char) => {
        expect(read(char)).toEqual(live);
      },
    );
  });
});
