import { addIncludes } from "@/features/ledger/utils/routed-includes";
import {
  aggregateOperatingCurrencies,
  deriveBeancountOptions,
  validityOptionLines,
} from "../beancount-options";
import { withStockClosingMarkers } from "../check-closing";
import { stockSyntaxErrors } from "../stock-syntax-errors";
import {
  scanInferredToleranceDefaults,
  scanInferToleranceFromCost,
  scanToleranceMultiplier,
  scanUsePreciseInterpolation,
} from "../tolerance-options";

/**
 * w31-routine/403: Beancount 3.2.3's lexer ends a line at `\n` alone; a `\r` is a
 * blank, and a `;` comment runs to the `\n` over one (`lexer.l`: `[ \t\r]+`,
 * `;.*`). Two ways of writing a live line still read it as absent:
 *
 * - on a CRLF ledger, a line that ends in a comment: the tolerance-option
 *   scans split the text at `\n` alone, so the comment stopped short of the
 *   line's `\r`. `option "inferred_tolerance_default" "USD:0.05" ; note` was
 *   no tolerance to the bulk-entries precheck or the journal export, and a
 *   commented `allow_pipe_separator` left every pipe reported;
 * - a comment that holds a lone `\r`: `.` stopped at it, so
 *   `option "name_assets" "Activos" ; a<CR>b` left the options read as
 *   `Assets`.
 *
 * Stock reads each line below live, written every way here; with the line
 * commented out each scanner reads something else, so each probe reads what
 * it is meant to.
 */
const WRITINGS = [
  ["with a comment, LF", "\n", " ; note"],
  ["with a comment, CRLF", "\r\n", " ; note"],
  ["without a comment, CRLF", "\r\n", ""],
  ["with a lone \\r in its comment, LF", "\n", " ; a\rb"],
  ["with a lone \\r in its comment, CRLF", "\r\n", " ; a\rb"],
] as const;

/** A scanner's file: its lines, the one it scans built from what is written there. */
type Ledger = (line: (written: string) => string) => string[];

/** Each scanner, its file, what it reads of that file, and what it reads of the line live. */
const SCANNERS: Array<
  [name: string, ledger: Ledger, read: (text: string) => unknown, live: unknown]
> = [
  [
    "the options endpoint's root name (beancount-options scanDirectives)",
    (line) => [line('option "name_assets" "Activos"')],
    (source) =>
      deriveBeancountOptions({ title: null, operatingCurrencies: [], source })
        .name_assets,
    "Activos",
  ],
  [
    "an included file's operating currency (beancount-options scanDirectives)",
    (line) => [line('option "operating_currency" "EUR"')],
    (other) =>
      aggregateOperatingCurrencies(
        [],
        { "main.bean": 'include "other.bean"\n', "other.bean": other },
        "main.bean",
      ),
    ["EUR"],
  ],
  [
    "inferred_tolerance_default (tolerance-options)",
    (line) => [line('option "inferred_tolerance_default" "USD:0.05"')],
    (text) =>
      [...scanInferredToleranceDefaults([text])].map(
        ([currency, tolerance]) => `${currency} ${tolerance.toFixed()}`,
      ),
    ["USD 0.05"],
  ],
  [
    "tolerance_multiplier (tolerance-options)",
    (line) => [line('option "tolerance_multiplier" "0.7"')],
    (text) => scanToleranceMultiplier([text]).toFixed(),
    "0.7",
  ],
  [
    "use_precise_interpolation (tolerance-options)",
    (line) => [line('option "use_precise_interpolation" "TRUE"')],
    (text) => scanUsePreciseInterpolation([text]),
    true,
  ],
  [
    "infer_tolerance_from_cost (tolerance-options)",
    (line) => [line('option "infer_tolerance_from_cost" "TRUE"')],
    (text) => scanInferToleranceFromCost([text]),
    true,
  ],
  [
    "the journal export's tolerance options (validityOptionLines)",
    (line) => [
      line('option "inferred_tolerance_default" "USD:0.05"'),
      line('option "tolerance_multiplier" "0.7"'),
    ],
    (text) => validityOptionLines(text),
    [
      'option "inferred_tolerance_default" "USD:0.05"',
      'option "tolerance_multiplier" "0.7"',
    ],
  ],
  [
    "allow_pipe_separator (stock-syntax-errors scanDirectives)",
    (line) => [
      line('option "allow_pipe_separator" "TRUE"'),
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "",
      '2026-01-02 * "shop" | "lunch"',
      "  Expenses:Food  10 USD",
      "  Assets:Cash  -10 USD",
    ],
    (text) =>
      stockSyntaxErrors({ "main.bean": text }, "main.bean").map(
        (error) => `${error.line} ${error.message}`,
      ),
    [],
  ],
  [
    "allow_pipe_separator glued/escaped (stock-syntax-errors scanDirectives)",
    (line) => [
      line('option"allow_pipe_separat\\or""\\TRUE"'),
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Expenses:Food USD",
      "",
      '2026-01-02 * "shop" | "lunch"',
      "  Expenses:Food  10 USD",
      "  Assets:Cash  -10 USD",
    ],
    (text) =>
      stockSyntaxErrors({ "main.bean": text }, "main.bean").map(
        (error) => `${error.line} ${error.message}`,
      ),
    [],
  ],
  [
    "a closing posting check_closing checks (check-closing CLOSING_LINE)",
    (line) => [
      'plugin "beancount.plugins.check_closing"',
      '2024-01-02 * "pay"',
      "  Liabilities:Loan  50 USD",
      line('    closing: "yes"'),
      "  Assets:Cash  -50 USD",
    ],
    (text) =>
      withStockClosingMarkers({ "main.bean": text }, "main.bean")[
        "main.bean"
      ]!.split(/\r?\n/u)[3],
    "    closing: TRUE",
  ],
  [
    "where a routed include goes (routed-includes INCLUDE_LINE_RE)",
    (line) => [line('include "a.bean"'), "2026-01-01 open Assets:Cash USD"],
    (text) =>
      addIncludes(text, ["b.bean"]).split(/\r?\n/u).indexOf('include "b.bean"'),
    1,
  ],
];

describe("a live line on a CRLF ledger, or with a lone \\r in its comment (w31-routine/403)", () => {
  describe.each(SCANNERS)("%s", (_name, ledger, read, live) => {
    const text = (eol: string, line: (written: string) => string) =>
      [...ledger(line), ""].join(eol);

    it("reads no line once it is commented out", () => {
      expect(read(text("\n", (written) => `; ${written}`))).not.toEqual(live);
    });

    it.each(WRITINGS)("reads the line %s", (_, eol, comment) => {
      expect(read(text(eol, (written) => `${written}${comment}`))).toEqual(
        live,
      );
    });
  });
});
