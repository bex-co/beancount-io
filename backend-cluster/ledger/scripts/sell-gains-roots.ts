/**
 * `sellgains` under the account roots a ledger's options name, on the live
 * engine through the parse and a write preview (w31-routine/439). Any
 * `name_*` option in the entry point, whatever its value, turned the check
 * off: a sale whose price disagreed with its proceeds previewed `valid` on
 * MCP and REST where `bean-check` refuses it. Stock's plugin counts the
 * proceeds under the asset, liability, equity and expense roots its options
 * name, so a renamed ledger is checked against its own names and a leg under
 * its income root does not count.
 *
 * The answers below are stock `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { fileMapRepoFactory } from "./single-file-repo";

const OFF =
  "Invalid price vs. proceeds/gains: (260.00 USD) vs. (250.00 USD); difference: (10.00 USD)";
const RENAMED = [
  'option "name_assets" "Activos"',
  'option "name_income" "Ingresos"',
  'option "name_equity" "Patrimonio"',
  'option "name_expenses" "Gastos"',
].join("\n");
const DEFAULT = { A: "Assets", I: "Income", E: "Equity", X: "Expenses" };
const SPANISH = { A: "Activos", I: "Ingresos", E: "Patrimonio", X: "Gastos" };
type Roots = typeof DEFAULT;

const SALE = '2026-02-01 * "sell"';
const SHORT = ["A:Cash  250.00 USD", "I:Gains  -50.00 USD"];

/**
 * The ledger under `head`, its sale's legs after the lot sold being `legs`
 * (none leaves the sale out). `A`, `I`, `E` and `X` stand for the asset,
 * income, equity and expense roots.
 */
function ledger(
  head: string,
  plugin: string,
  roots: Roots,
  legs: string[],
): string {
  return [
    head,
    `plugin "beancount.plugins.${plugin}"`,
    "2026-01-01 open A:Broker",
    "2026-01-01 open A:Cash USD",
    "2026-01-01 open I:Gains USD",
    "2026-01-01 open I:Proceeds USD",
    "2026-01-01 open X:Fees USD",
    "2026-01-01 open E:Open USD",
    '2026-01-02 * "fund"',
    "  A:Cash  1000.00 USD",
    "  E:Open  -1000.00 USD",
    '2026-01-03 * "buy"',
    "  A:Broker  5 QASGR {100.00 USD}",
    "  A:Cash  -500.00 USD",
    ...(legs.length === 0
      ? []
      : [
          SALE,
          "  A:Broker  -2 QASGR {100.00 USD} @ 130.00 USD",
          ...legs.map((leg) => `  ${leg}`),
        ]),
    "",
  ]
    .join("\n")
    .replace(/\b([AIEX]):/gu, (_, root: keyof Roots) => `${roots[root]}:`);
}

const saleLine = (text: string) => text.split("\n").indexOf(SALE) + 1;

/** Each ledger, and whether stock refuses its sale. */
const CASES: Array<[string, string, string, Roots, string[], boolean]> = [
  [
    'an explicit `option "name_assets" "Assets"`',
    'option "name_assets" "Assets"',
    "sellgains",
    DEFAULT,
    SHORT,
    true,
  ],
  [
    'an explicit `option "name_income" "Income"`',
    'option "name_income" "Income"',
    "sellgains",
    DEFAULT,
    SHORT,
    true,
  ],
  ["renamed roots", RENAMED, "sellgains", SPANISH, SHORT, true],
  ["renamed roots, run by pedantic", RENAMED, "pedantic", SPANISH, SHORT, true],
  [
    "renamed roots, a fee under the expense root making up the price",
    RENAMED,
    "sellgains",
    SPANISH,
    ["A:Cash  259.00 USD", "X:Fees  1.00 USD", "I:Gains  -60.00 USD"],
    false,
  ],
  [
    "renamed roots, the shortfall booked to the income root",
    RENAMED,
    "sellgains",
    SPANISH,
    ["A:Cash  250.00 USD", "I:Proceeds  10.00 USD", "I:Gains  -60.00 USD"],
    true,
  ],
];

export async function verifySellGainsRoots(): Promise<void> {
  for (const [what, head, plugin, roots, legs, refused] of CASES) {
    const text = ledger(head, plugin, roots, legs);
    const snapshot = await parseLedgerFiles({ "main.bean": text }, "main.bean");
    deepStrictEqual(
      snapshot.errors
        .filter((error) => error.message.startsWith("Invalid price vs."))
        .map((error) => [error.line, error.code, error.message]),
      refused ? [[saleLine(text), "PLUGIN", OFF]] : [],
      `sellgains under ${what} reads stock's verdict (w31-routine/439)`,
    );
  }

  // A write preview of the sale onto the renamed ledger without it: the
  // preview a dry run on MCP, REST or GraphQL answers with.
  const after = ledger(RENAMED, "sellgains", SPANISH, SHORT);
  const data = new LedgerDataService(
    fileMapRepoFactory({
      "main.bean": ledger(RENAMED, "sellgains", SPANISH, []),
    }) as never,
    {} as never,
  );
  const preview = await data.checkProjectedErrors({
    ledgerId: "synthetic/sell-gains-roots",
    userId: undefined,
    overlays: [
      { path: "main.bean", content: Buffer.from(after).toString("base64") },
    ],
  });
  deepStrictEqual(
    preview.map((error) => [error.source?.lineno, error.message]),
    [[saleLine(after), OFF]],
    "a dry run of the sale onto a renamed ledger reads stock's sellgains error (w31-routine/439)",
  );
  console.log(
    "✓ sellgains counts the proceeds under the roots the ledger's options name (w31-routine/439)",
  );
}
