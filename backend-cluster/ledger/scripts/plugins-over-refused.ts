/**
 * Stock's checking plugins over a transaction the ledger refuses, on the live
 * engine through the real services (w31-routine/204). Stock books every transaction
 * before any plugin runs, and a group of postings that fails to book is gone
 * from the entry, so its plugins never read a refused sale. The ledger's
 * plugin checks read it whole: a sale of a ticker the account never held added
 * `More than one currency`, an account named only by a sale larger than the
 * lots was not `Unused`, a refused sale from a parent added `Non-leaf
 * account`, and `onecommodity` placed its error on a refused transaction or on
 * an elided posting stock drops for a zero residual. Every write preview
 * counted the difference as a new error, or missed one. The expected errors
 * and lines are `bean-check` 3.2.3's on the same text; the engine's own words
 * for the refusal stay.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { committingRepo } from "./entry-move";

const head = (plugin: string) =>
  [
    `plugin "beancount.plugins.${plugin}"`,
    '2026-11-01 open Assets:Broker "FIFO"',
    "2026-11-01 open Assets:Broker:Sub",
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Income:Gains",
    "",
    '2026-11-02 * "buy"',
    "  Assets:Broker:Sub  5 QARXV {10 USD}",
    "  Assets:Cash  -50 USD",
    "",
  ].join("\n");

/** A sale of `units` from `account`, its gain elided, on line 11. */
const sale = (account: string, units: string) =>
  [
    '2026-11-03 * "sale"',
    `  ${account}  ${units} {} @ 12 USD`,
    "  Assets:Cash  24 USD",
    "  Income:Gains",
    "",
  ].join("\n");

const NEVER_HELD = 'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2026-11-03, "sale")';
const TOO_LARGE =
  'Not enough units in Assets:Broker:Sub: requested 9, available 5; not enough to reduce (2026-11-03, "sale")';

function fail(message: string): never {
  throw new Error(`plugins over refused transactions: ${message}`);
}

/** The ledger's errors over `text`, as `[line, message]`. */
async function reported(text: string) {
  return (await parseLedgerFiles({ "main.bean": text }, "main.bean")).errors
    .filter((error) => error.severity === "error")
    .map((error) => [error.line, error.message] as const);
}

/**
 * `with` as a write preview over the ledger `without`: the errors after and
 * the new ones, as a write gate reads them.
 */
async function preview(without: string, withSale: string, name: string) {
  const { factory } = committingRepo({ "main.bean": without });
  const data = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: `synthetic/${name}`, userId: undefined };
  const before = await data.getErrors(params);
  const after = await data.checkProjectedErrors({
    ...params,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(withSale).toString("base64"),
      },
    ],
  });
  const { newErrors } = await projectNewLedgerErrors(after, async () => before);
  return newErrors.map((error) => error.message);
}

async function expect(
  what: string,
  plugin: string,
  posting: [string, string],
  errors: (readonly [number | null, string])[],
  added: string[],
) {
  const without = head(plugin);
  const withSale = `${without}\n${sale(...posting)}`;
  const found = await reported(withSale);
  try {
    deepStrictEqual(found, errors);
  } catch {
    fail(`${what} reports ${JSON.stringify(found)}`);
  }
  const fresh = await preview(without, withSale, `refused-${plugin}`);
  try {
    deepStrictEqual(fresh, added);
  } catch {
    fail(`${what}'s preview adds ${JSON.stringify(fresh)}`);
  }
}

async function verifyRefusedSales(): Promise<void> {
  await expect(
    "onecommodity over a sale of a ticker never held",
    "onecommodity",
    ["Assets:Broker:Sub", "-2 QARXW"],
    [[11, NEVER_HELD]],
    [NEVER_HELD],
  );
  await expect(
    "nounused over a sale larger than the lots",
    "nounused",
    ["Assets:Broker:Sub", "-9 QARXV"],
    [
      [11, TOO_LARGE],
      [2, "Unused account 'Assets:Broker'"],
      [5, "Unused account 'Income:Gains'"],
    ],
    [TOO_LARGE],
  );
  await expect(
    "leafonly over a sale from the parent",
    "leafonly",
    ["Assets:Broker", "-2 QARXV"],
    [[11, NEVER_HELD]],
    [NEVER_HELD],
  );
  await expect(
    "check_commodity over a sale of an undeclared ticker",
    "check_commodity",
    ["Assets:Broker:Sub", "-2 QARXW"],
    [
      [11, NEVER_HELD],
      [null, "Missing Commodity directive for 'QARXV' in 'Assets:Broker:Sub'"],
      [null, "Missing Commodity directive for 'USD' in 'Assets:Broker:Sub'"],
    ],
    [NEVER_HELD],
  );
  console.log(
    "✓ onecommodity, nounused, leafonly and check_commodity read no posting of a transaction the ledger refuses, and a preview adds only its refusal (w31-routine/204)",
  );
}

/** `onecommodity`'s place: the last entry that holds the account as booked. */
async function verifyBookedPlace(): Promise<void> {
  const text = [
    'plugin "beancount.plugins.onecommodity"',
    "2026-11-01 open Assets:Broker",
    "2026-11-01 open Assets:Cash",
    "2026-11-01 open Income:Gains",
    "",
    '2026-11-02 * "income usd"',
    "  Income:Gains  -5 USD",
    "  Assets:Cash  5 USD",
    "",
    '2026-11-02 * "income eur"',
    "  Income:Gains  -5 EUR",
    "  Assets:Cash  5 EUR",
    "",
    '2026-11-03 * "conversion"',
    "  Assets:Broker  -1 QAW @ 11 USD",
    "  Assets:Cash  11 USD",
    "  Income:Gains",
    "",
  ].join("\n");
  const placed = (await reported(text)).map(
    ([line, message]) => [line, message.replace(/: \S+$/u, "")] as const,
  );
  try {
    deepStrictEqual(placed, [
      [10, "More than one currency in account 'Income:Gains'"],
      [14, "More than one currency in account 'Assets:Cash'"],
    ]);
  } catch {
    fail(`an elided posting dropped for a zero residual: ${JSON.stringify(placed)}`);
  }
  console.log(
    "✓ onecommodity places its error on the last entry as booked, not on an elided posting stock drops for a zero residual (w31-routine/204)",
  );
}

export async function verifyPluginsOverRefused(): Promise<void> {
  await verifyRefusedSales();
  await verifyBookedPlace();
}
