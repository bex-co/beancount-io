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
 * stubbed; here a key at the cap is timed through `grown` against the same key
 * at a sixteenth of the cap, which catches a reading that grows with the
 * square of the key's length again.
 */
import { ok } from "node:assert";
import { normalizeBqlQueryForEngine } from "@/features/ledger/service/ledger-shell-service";
import { scaled } from "@/foundation/rustledger/__tests__/growth";
import { queryLedgerFilesResult } from "@/foundation/rustledger/engine";

const CAP = 262_144;
const HEAD = "SELECT date GROUP BY ";
const FILES = { "main.bean": "2026-01-01 open Assets:Cash USD\n" };

/** `units(` nested `levels` times around `core`. */
const nested = (core: string, levels: number) =>
  `${HEAD}${"units(".repeat(levels)}${core}${")".repeat(levels)}`;

/** `units(` nested around `core` as deep as `size` bytes hold. */
const filling = (core: string, size: number) =>
  nested(core, Math.floor((size - HEAD.length - core.length) / 7));

/** The engine's first error for `query`, through the worker pool. */
const answer = async (query: string) =>
  (
    await queryLedgerFilesResult(
      FILES,
      "main.bean",
      normalizeBqlQueryForEngine(query),
    )
  ).errors[0]?.message ?? "";

export async function verifyNestedGroupKeys(): Promise<void> {
  for (const [core, expected] of [
    ["x", "expression nesting too deep"],
    ["balance", "GROUP-BY a non-hashable type is not supported: units(units("],
  ] as const) {
    const deep = await answer(nested(core, 400));
    ok(
      deep.includes(expected),
      `a GROUP BY key of units( over ${core}, 400 levels deep, answers "${expected}", not: ${deep.slice(0, 160)}`,
    );
    const { value, ms, limit } = await scaled(CAP, (size) =>
      answer(filling(core, size)),
    );
    ok(
      value.includes(expected),
      `a GROUP BY key of units( over ${core} at the cap answers "${expected}", not: ${value.slice(0, 160)}`,
    );
    ok(
      ms < limit,
      `a GROUP BY key of units( over ${core} at the cap answers in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times a sixteenth of the cap)`,
    );
  }
  console.log(
    "✓ a GROUP BY key of units( nested to the query size cap gets the answer it gets 400 levels deep (w31-routine/381)",
  );
}
