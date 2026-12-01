/**
 * The inferred pad tolerance scales with `tolerance_multiplier` (live
 * engine). Stock's `get_balance_tolerance` reads the option from the options
 * map, so a 0.01 gap on a 2-place assertion pads under a zero multiplier and
 * is left unused under the default, while a 0.005 gap on a 3-place assertion
 * is left unused under a wide multiplier of 10 and pads under the default.
 * `pad-tolerance.ts` hardcoded the default 0.5, so both directions read
 * wrong here: a false "Unused Pad entry" (and a cascading balance failure)
 * where stock pads, and a kept padding where stock leaves the pad unused.
 *
 * The answers below are stock 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";

async function served(
  option: string,
  asserted: string,
): Promise<{ padded: number; errors: string[] }> {
  const source = [
    "2024-01-01 open Assets:Cash USD",
    "2024-01-01 open Equity:Opening USD",
    ...(option ? [`option "tolerance_multiplier" "${option}"`] : []),
    '2024-01-02 * "opening"',
    "  Assets:Cash  100.00 USD",
    "  Equity:Opening",
    "2024-01-03 pad Assets:Cash Equity:Opening",
    `2024-01-04 balance Assets:Cash ${asserted} USD`,
    "",
  ].join("\n");
  const snapshot = await parseLedgerFiles({ "main.bean": source }, "main.bean", {
    today: "2099-01-01",
  });
  return {
    padded: snapshot.directives.filter(
      (directive) =>
        directive.type === "transaction" &&
        (directive.narration ?? "").includes("Padding inserted"),
    ).length,
    errors: snapshot.errors.map((error) => error.message),
  };
}

export async function verifyPadToleranceMultiplier(): Promise<void> {
  // A 0.01 gap on a 2-place assertion: stock pads at 0.0, leaves unused
  // (and the balance still passes) at the default.
  deepStrictEqual(await served("0.0", "100.01"), { padded: 1, errors: [] });
  deepStrictEqual(await served("", "100.01"), {
    padded: 0,
    errors: ["Unused Pad entry"],
  });
  // A 0.005 gap on a 3-place assertion: stock leaves unused at 10, pads at
  // the default.
  deepStrictEqual(await served("10", "100.005"), {
    padded: 0,
    errors: ["Unused Pad entry"],
  });
  deepStrictEqual(await served("", "100.005"), { padded: 1, errors: [] });
  console.log(
    "✓ pad tolerance follows the ledger's tolerance_multiplier (stock parity)",
  );
}
