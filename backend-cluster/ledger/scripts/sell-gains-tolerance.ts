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
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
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
  console.log("✓ sellgains infers no tolerance from an interpolated leg (w31-routine/207)");
}
