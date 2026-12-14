/**
 * `sellgains` on a `@@` sale whose proceeds differ from its priced value by
 * 28-digit dust, on the live engine through the parse and a write preview
 * (w31-routine/207). Stock's plugin infers its tolerance only from the postings the
 * ledger wrote: an interpolated one carries `__automatic__` and
 * `infer_tolerances` skips it. The engine's stream does not mark one, so an
 * elided gains leg of `-69.625 USD` widened USD to 0.001 and a sale of 3
 * units for `@@ 100 USD` against `100 USD` read clean, where stock refuses
 * `99.99999999999999999999999999 USD` against `100 USD`. The message is
 * stock's too: the one-lot price is the total divided to stock's 28 digits,
 * where the engine keeps 29.
 *
 * The answers below are stock `bean-check` 3.2.3's on the same text. A gains
 * leg the ledger writes still widens the tolerance, and `7 × 100/7` reads
 * 100 at 28 digits, so both stay clean.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, ok } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  parseLedgerFiles,
  parseLedgerFilesInProcess,
} from "@/foundation/rustledger/engine";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  'plugin "beancount.plugins.sellgains"',
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Income:Gains",
];
const buy = (units: string, cost: string, cash: string) => [
  '2026-01-02 * "buy"',
  `  Assets:Broker  ${units} X {${cost} USD}`,
  `  Assets:Cash  ${cash} USD`,
];
const sell = (units: string, price: string, gains = "") => [
  '2026-01-03 * "sell"',
  `  Assets:Broker  -${units} X {} ${price}`,
  "  Assets:Cash  100 USD",
  `  Income:Gains${gains}`,
];
const text = (...blocks: string[][]) => [...OPENS, ...blocks.flat(), ""].join("\n");

const OFF_BY_DUST =
  "Invalid price vs. proceeds/gains: (99.99999999999999999999999999 USD) vs. (100 USD); difference: (-0.00000000000000000000000001 USD)";

/** Each ledger, and stock's errors on it as `[line, message]`. */
const CASES: Array<[string, string, Array<[number, string]>]> = [
  [
    "a one-lot `@@` sale",
    text(buy("3", "10.125", "-30.375"), sell("3", "@@ 100 USD")),
    [[8, OFF_BY_DUST]],
  ],
  [
    "a `@@` sale split across two lots",
    text(
      buy("2", "10.125", "-20.25"),
      buy("2", "12", "-24"),
      sell("3", "@@ 100 USD"),
    ),
    [[11, OFF_BY_DUST]],
  ],
  [
    "a `@` sale",
    text(buy("3", "10.125", "-30.375"), sell("3", "@ 33.3333 USD")),
    [
      [
        8,
        "Invalid price vs. proceeds/gains: (99.9999 USD) vs. (100 USD); difference: (-0.0001 USD)",
      ],
    ],
  ],
  [
    "the one-lot sale with its gains leg written",
    text(
      buy("3", "10.125", "-30.375"),
      sell("3", "@@ 100 USD", "  -69.625 USD"),
    ),
    [],
  ],
  [
    "a one-lot sale of 7 units for 100 USD",
    text(buy("7", "10.125", "-70.875"), sell("7", "@@ 100 USD")),
    [],
  ],
];

export async function verifySellGainsTolerance(): Promise<void> {
  for (const [what, ledger, stock] of CASES) {
    const snapshot = await parseLedgerFiles({ "main.bean": ledger }, "main.bean", {
      today: "2099-01-01",
    });
    deepStrictEqual(
      snapshot.errors.map((error) => [error.line, error.message]),
      stock,
      `${what} reads stock's sellgains errors (w31-routine/207)`,
    );
  }

  // A write preview of the one-lot sale onto the ledger without it: the
  // preview a dry run on MCP, REST or GraphQL answers with.
  const [, sale] = CASES[0]!;
  const before = text(buy("3", "10.125", "-30.375"));
  const data = new LedgerDataService(
    fileMapRepoFactory({ "main.bean": before }) as never,
    {} as never,
  );
  const preview = await data.checkProjectedErrors({
    ledgerId: "synthetic/sell-gains-tolerance",
    userId: undefined,
    overlays: [
      { path: "main.bean", content: Buffer.from(sale).toString("base64") },
    ],
  });
  deepStrictEqual(
    preview.map((error) => [error.source?.lineno, error.message]),
    [[8, OFF_BY_DUST]],
    "a dry run of the one-lot sale reads stock's sellgains error (w31-routine/207)",
  );

  // w31-routine/490: malformed `inferred_tolerance_default` under `sellgains`
  // must not throw a BigNumber error; it returns directives and preserves E7002.
  for (const bad of ["USD:bogus", "USD:1.2.3"]) {
    const malformed = [
      'plugin "beancount.plugins.sellgains"',
      `option "inferred_tolerance_default" "${bad}"`,
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Income:Salary USD",
      '2026-01-02 * "Pay"',
      "  Assets:Cash 10.00 USD",
      "  Income:Salary -10.00 USD",
      "",
    ].join("\n");
    const parsed = await parseLedgerFilesInProcess(
      { "main.bean": malformed },
      "main.bean",
    );
    ok(
      parsed.directives.length === 3,
      `malformed inferred_tolerance_default "${bad}" still returns directives (w31-routine/490)`,
    );
    ok(
      parsed.errors.some((error) => error.code === "E7002"),
      `malformed inferred_tolerance_default "${bad}" preserves E7002 (w31-routine/490)`,
    );
  }

  // Valid USD and * defaults still govern sellgains tolerance checks live.
  const withValidDefaults = [
    'plugin "beancount.plugins.sellgains"',
    'option "inferred_tolerance_default" "USD:0.01"',
    'option "inferred_tolerance_default" "*:0.005"',
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Income:Gains USD",
    '2026-01-02 * "buy"',
    "  Assets:Broker  1 X {10.00 USD}",
    "  Assets:Cash  -10.00 USD",
    '2026-01-03 * "sell"',
    "  Assets:Broker  -1 X {10.00 USD} @ 12.00 USD",
    "  Assets:Cash  12.02 USD",
    "  Income:Gains  -2.02 USD",
    "",
  ].join("\n");
  const validParsed = await parseLedgerFilesInProcess(
    { "main.bean": withValidDefaults },
    "main.bean",
  );
  deepStrictEqual(
    validParsed.errors,
    [],
    "valid inferred_tolerance_default still governs sellgains (w31-routine/490)",
  );

  // w31-routine/490 audit: malformed price lines under implicit_prices do not
  // crash BigNumber in stock-implicit-prices or refused-implicit-prices.
  for (const badPrice of [
    "2026-01-02 price BTC , USD",
    "2026-01-02 price BTC . USD",
    "2026-01-02 price BTC  USD",
  ]) {
    const ledger = [
      'plugin "beancount.plugins.implicit_prices"',
      '2026-01-01 open Assets:Stock "AVERAGE"',
      "2026-01-01 open Assets:Cash USD",
      badPrice,
      '2026-01-02 * "buy"',
      "  Assets:Stock 1 BTC {100 USD}",
      "  Assets:Cash -100 USD",
      '2026-01-03 * "sell"',
      "  Assets:Stock -1 BTC {*} @ 110 USD",
      "  Assets:Cash 110 USD",
      "",
    ].join("\n");
    const parsed = await parseLedgerFilesInProcess(
      { "main.bean": ledger },
      "main.bean",
    );
    ok(
      parsed.errors.length > 0,
      `malformed price "${badPrice}" parses without throwing and reports errors (w31-routine/490)`,
    );
  }

  // w31-routine/607: earlier same-day comments, metadata, inline comments, or
  // mixed-cost transactions containing `{` and `@` must never steal the sale's
  // block in sellgains (live parse + dry-run preview).
  const OFF_301 =
    "Invalid price vs. proceeds/gains: (300.9999999999999999999999999 USD) vs. (301 USD); difference: (-0.0000000000000000000000001 USD)";
  const noisyCases: Array<[string, string[], string[], [number, string]]> = [
    [
      "earlier comment with { and @",
      [
        '2026-01-03 * "Earlier note"',
        "  ; note {x} @ y",
        "  Assets:Cash  10 USD",
        "  Income:Gains  -10 USD",
      ],
      [
        '2026-01-03 * "Sell exact"',
        "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
        "  Assets:Cash  301 USD",
        "  Income:Gains",
      ],
      [12, OFF_301],
    ],
    [
      "earlier metadata with { and @",
      [
        '2026-01-03 * "Earlier meta"',
        '  memo: "see {a} @ b"',
        "  Assets:Cash  10 USD",
        "  Income:Gains  -10 USD",
      ],
      [
        '2026-01-03 * "Sell exact"',
        "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
        "  Assets:Cash  301 USD",
        "  Income:Gains",
      ],
      [12, OFF_301],
    ],
    [
      "larger proceeds mismatch after noisy comment",
      [
        '2026-01-03 * "Earlier note"',
        "  ; note {x} @ y",
        "  Assets:Cash  10 USD",
        "  Income:Gains  -10 USD",
      ],
      [
        '2026-01-03 * "Sell mismatch"',
        "  Assets:Broker  -3 VTI {100 USD} @ 100 USD",
        "  Assets:Cash  305 USD",
        "  Income:Gains  -5 USD",
      ],
      [
        12,
        "Invalid price vs. proceeds/gains: (300 USD) vs. (305 USD); difference: (-5 USD)",
      ],
    ],
  ];
  for (const [label, earlier, saleBlock, expected] of noisyCases) {
    const ledger = [
      'plugin "beancount.plugins.sellgains"',
      "2026-01-01 open Assets:Broker",
      "2026-01-01 open Assets:Cash USD",
      "2026-01-01 open Income:Gains USD",
      '2026-01-02 * "Buy"',
      "  Assets:Broker  3 VTI {100 USD}",
      "  Assets:Cash  -300 USD",
      ...earlier,
      ...saleBlock,
      "",
    ].join("\n");
    const parsed = await parseLedgerFilesInProcess(
      { "main.bean": ledger },
      "main.bean",
    );
    deepStrictEqual(
      parsed.errors.map((error) => [error.line, error.message]),
      [expected],
      `sellgains locates the sale after ${label} (w31-routine/607)`,
    );
  }
  const noisyPreviewLedger = [
    'plugin "beancount.plugins.sellgains"',
    "2026-01-01 open Assets:Broker",
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Income:Gains USD",
    '2026-01-02 * "Buy"',
    "  Assets:Broker  3 VTI {100 USD}",
    "  Assets:Cash  -300 USD",
    '2026-01-03 * "Earlier note"',
    "  ; note {x} @ y",
    "  Assets:Cash  10 USD",
    "  Income:Gains  -10 USD",
    '2026-01-03 * "Sell exact"',
    "  Assets:Broker  -3 VTI {100 USD} @@ 301 USD",
    "  Assets:Cash  301 USD",
    "  Income:Gains",
    "",
  ].join("\n");
  const noisyPreview = await data.checkProjectedErrors({
    ledgerId: "synthetic/sell-gains-locator-607",
    userId: undefined,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(noisyPreviewLedger).toString("base64"),
      },
    ],
  });
  deepStrictEqual(
    noisyPreview.map((error) => [error.source?.lineno, error.message]),
    [[12, OFF_301]],
    "dry-run preview rejects invalid @@ sale after noisy same-day comment (w31-routine/607)",
  );
  console.log("✓ sellgains infers no tolerance from an interpolated leg (w31-routine/207)");
}
