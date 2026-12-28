/**
 * Balance verdicts around pads, on the live engine through the real services
 * (w31-routine/273). rustledger 0.24.0 checks balances in a pass of its own, which
 * reads pads otherwise than the padding it books and the service serves:
 * that pass closes a pad at the second balance in a currency it padded, so a
 * later currency's first balance failed beside its own padding; and it goes
 * on padding after an unused pad or twin pads, so a later balance failed with
 * the amount that read beside the one the re-check without them reports. It
 * also put "Unused Pad entry" on a pad whose padding it served.
 *
 * Every answer below is stock `bean-check` 3.2.3's on the same text, at the
 * same lines, in the engine's words for a failed balance. Each padding
 * already matched stock's.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { BeancountError } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

const OPENS = [
  "2026-01-01 open Assets:Bank:Checking",
  "2026-01-01 open Equity:Opening-Balances",
  "2026-01-01 open Equity:Gifts",
  "2026-01-01 open Income:Salary",
];
const PAD = "2026-09-01 pad Assets:Bank:Checking Equity:Opening-Balances";
const GIFTS = (day: string) =>
  `2026-09-${day} pad Assets:Bank:Checking Equity:Gifts`;
const balance = (day: string, amount: string) =>
  `2026-09-${day} balance Assets:Bank:Checking ${amount}`;
const ledger = (...lines: string[]) => [...OPENS, ...lines].join("\n") + "\n";

/** The pad fills 100 USD, then 50 EUR on its first EUR balance, after a second USD one. */
const SECOND_CURRENCY = ledger(
  PAD,
  balance("02", "100.00 USD"),
  balance("03", "100.00 USD"),
  balance("04", "50.00 EUR"),
);
/** The same, with the second USD balance failing. */
const AFTER_A_FAILURE = ledger(
  PAD,
  balance("02", "100.00 USD"),
  balance("03", "120.00 USD"),
  balance("03", "50.00 EUR"),
);
/** A pad its first balance did not need, then two balances it does not fill. */
const UNUSED_PAD = ledger(
  PAD,
  balance("02", "0.00 USD"),
  balance("04", "50.00 USD"),
  balance("05", "30.00 USD"),
);
/** Twin pads, then two balances after the one they fill. */
const TWINS = ledger(
  PAD,
  PAD,
  balance("02", "10.00 USD"),
  balance("04", "50.00 USD"),
  balance("06", "10.00 USD"),
);
/** Two pads on one account from two sources, the earlier unused. */
const TWO_SOURCES = ledger(
  PAD,
  GIFTS("02"),
  balance("04", "30.00 USD"),
  balance("05", "10.00 USD"),
  '2026-09-05 * "pay"',
  "  Assets:Bank:Checking  10.00 USD",
  "  Income:Salary",
  balance("06", "10.00 USD"),
);
/** Twin pads, then another pad that fills a later balance. */
const PAD_AFTER_TWINS = ledger(
  PAD,
  PAD,
  balance("02", "10.00 USD"),
  GIFTS("03"),
  balance("03", "20.00 USD"),
  balance("04", "20.00 USD"),
);
/** Twin pads whose padding (0.01 USD) is within the balance's tolerance. */
const TWINS_WITHIN_TOLERANCE = ledger(
  '2026-08-31 * "pay"',
  "  Assets:Bank:Checking  10.00 USD",
  "  Income:Salary",
  PAD,
  PAD,
  balance("02", "9.99 USD"),
);

const failed = (line: number, expected: string, got: string) =>
  `E2001@${line} Balance failed for Assets:Bank:Checking: expected ${expected}, got ${got}`;
const unused = (line: number) => `E2003@${line} Unused Pad entry`;
const listed = (errors: readonly BeancountError[]) =>
  errors.map((error) => `${error.code}@${error.line} ${error.message}`).sort();

async function errorsOf(source: string): Promise<string[]> {
  const { errors } = await parseLedgerFiles(
    { "main.bean": source },
    "main.bean",
    { today: "2099-01-01" },
  );
  return listed(errors);
}

export async function verifyPadVerdicts(): Promise<void> {
  // Since 0.25 the raw engine passes a balance its own padding fills, and
  // reads a later balance without padding it never books, as stock does, so
  // the service no longer checks the ledger again without its pads (w6/m14).
  const mod = await loadRustledger();
  const raw = (source: string) => {
    const ledger = mod.Ledger.fromFiles({ "main.bean": source }, "main.bean");
    const errors = listed(ledger.getErrors());
    const padded = ledger
      .expandPads()
      .padding_transactions.flatMap((transaction) =>
        transaction.type === "transaction"
          ? [transaction.postings[0].units?.currency]
          : [],
      );
    ledger.free();
    return { errors, padded };
  };
  deepStrictEqual(
    raw(SECOND_CURRENCY),
    { errors: [], padded: ["USD", "EUR"] },
    "canary: the raw engine passes the EUR balance it pads, as stock (w31-routine/273)",
  );
  deepStrictEqual(
    raw(UNUSED_PAD).errors,
    [
      failed(7, "50.00 USD", "0 USD"),
      failed(8, "30.00 USD", "0 USD"),
      unused(5),
    ],
    "canary: the raw engine reads 0 USD after an unused pad, as stock (w31-routine/273)",
  );

  deepStrictEqual(
    await errorsOf(SECOND_CURRENCY),
    [],
    "a pad's first EUR balance after a second USD one passes on its padding, as stock (w31-routine/273)",
  );
  deepStrictEqual(
    await errorsOf(AFTER_A_FAILURE),
    [failed(7, "120.00 USD", "100.00 USD")],
    "a pad's first EUR balance after a failing USD one passes, and only the USD one fails, as stock (w31-routine/273)",
  );
  deepStrictEqual(
    await errorsOf(UNUSED_PAD),
    [
      failed(7, "50.00 USD", "0 USD"),
      failed(8, "30.00 USD", "0 USD"),
      unused(5),
    ],
    "after an unused pad each failing balance is reported once, at stock's amount (w31-routine/273)",
  );
  deepStrictEqual(
    await errorsOf(TWINS),
    [failed(8, "50.00 USD", "10.00 USD"), unused(5)],
    "after twin pads a balance stock passes is not failed with padding the engine never booked (w31-routine/273)",
  );
  deepStrictEqual(
    await errorsOf(TWO_SOURCES),
    [
      failed(12, "10.00 USD", "40.00 USD"),
      failed(8, "10.00 USD", "30.00 USD"),
      unused(5),
    ],
    "after two pads from two sources each failing balance is reported once, at stock's amount (w31-routine/273)",
  );
  deepStrictEqual(
    await errorsOf(PAD_AFTER_TWINS),
    [failed(9, "20.00 USD", "10.00 USD"), unused(5)],
    "a pad after twin pads whose padding is served is not reported unused, as stock (w31-routine/273)",
  );
  deepStrictEqual(
    await errorsOf(TWINS_WITHIN_TOLERANCE),
    [unused(8), unused(9)],
    "twin pads padded within tolerance are each reported unused once, as stock (w31-routine/273)",
  );

  // Every write preview (updateLedgerFiles' dry run on MCP and REST,
  // GraphQL's updateLedgerFile) diffs this error list against the ledger's.
  const { factory } = committingRepo({ "main.bean": ledger() });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/pad-verdicts", userId: undefined };
  const preview = async (source: string) =>
    (
      await projectNewLedgerErrors(
        await service.checkProjectedErrors({
          ...params,
          overlays: [
            {
              path: "main.bean",
              content: Buffer.from(source).toString("base64"),
            },
          ],
        }),
        () => service.getErrors(params),
      )
    ).newErrors
      .map((error) => `${error.source?.lineno} ${error.message}`)
      .sort();
  deepStrictEqual(
    await preview(SECOND_CURRENCY),
    [],
    "a write adding a pad filled in two currencies previews no new error (w31-routine/273)",
  );
  deepStrictEqual(
    await preview(UNUSED_PAD),
    [
      "5 Unused Pad entry",
      "7 Balance failed for Assets:Bank:Checking: expected 50.00 USD, got 0 USD (50.00 too little)",
      "8 Balance failed for Assets:Bank:Checking: expected 30.00 USD, got 0 USD (30.00 too little)",
    ],
    "a write adding an unused pad previews stock's three errors, each balance once (w31-routine/273)",
  );
  console.log(
    "✓ balances around pads read the padding the ledger serves: a pad's later currency, a balance after an unused or twin pad, and a pad after twins, as stock (w31-routine/273)",
  );
}
