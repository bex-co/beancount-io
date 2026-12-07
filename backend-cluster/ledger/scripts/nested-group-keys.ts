/**
 * A `GROUP BY` key of inventory calls nested to the 262,144 bytes backend-v2
 * lets a query hold, on the live engine through the worker pool (w31-routine/381).
 * The inventory GROUP BY guard read each level's arguments again and recursed
 * once per level, so at 64 KB it threw `RangeError: Maximum call stack size
 * exceeded` and failed the query in place of the engine's own refusal of the
 * nesting, and at the cap it ran the heap out. It now reads the chain one
 * level at a time, and a key at the cap is answered as one 400 levels deep
 * is: the engine refuses the nesting, or, over `balance`, the guard refuses
 * the grouping first.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test). The time each
 * takes is checked in jest (`query-guard-scale.test.ts`), with the engine
 * stubbed; the bound here only catches a reading that grows with the square
 * of the key's length again.
 */
import { ok } from "node:assert";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { queryLedgerFilesResult } from "@/foundation/rustledger/engine";

const CAP = 262_144;
const HEAD = "SELECT date GROUP BY ";
const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };
const BOUND_MS = 5000;

/** `units(` nested `depth` times around `core`, or as deep as the cap allows. */
const nested = (core: string, depth?: number) => {
  const deepest = Math.floor((CAP - HEAD.length - core.length) / 7);
  const levels = depth ?? deepest;
  return `${HEAD}${"units(".repeat(levels)}${core}${")".repeat(levels)}`;
};

export async function verifyNestedGroupKeys(): Promise<void> {
  for (const [core, answer] of [
    ["x", "expression nesting too deep"],
    ["balance", "GROUP-BY a non-hashable type is not supported: units(units("],
  ] as const) {
    for (const depth of [400, undefined]) {
      const query = nested(core, depth);
      const started = performance.now();
      const result = await queryLedgerFilesResult(
        FILES,
        "main.bean",
        normalizeBqlQueryForEngine(query),
      );
      const ms = performance.now() - started;
      const message = result.errors[0]?.message ?? "";
      ok(
        message.includes(answer),
        `a GROUP BY key of units( over ${core}, ${query.length} bytes, answers "${answer}", not: ${message.slice(0, 160)}`,
      );
      ok(
        ms < BOUND_MS,
        `a GROUP BY key of units( over ${core}, ${query.length} bytes, answers in ${ms.toFixed(0)} ms, under ${BOUND_MS} ms`,
      );
    }
  }
  console.log(
    "✓ a GROUP BY key of units( nested to the query size cap gets the answer it gets 400 levels deep (w31-routine/381)",
  );
}
