/**
 * A ledger whose every added line the parser refuses, on the live engine
 * through the request path (w31-routine/336). Work on each error that reads its
 * whole file again made a load take errors × file size: 20,000 lines of
 * `x usd` held a worker for 30 s.
 *
 * Each load is timed through `grown` against the same ledger with a sixteenth
 * of the lines added: a load linear in the file's size grows about 16 times,
 * one that reads the file again for each error about 256 times.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { ok } from "node:assert";
import { grown, SCALE } from "@/foundation/rustledger/__tests__/growth";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";

const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
  "2026-08-29 balance Assets:Cash  49.75 USD",
];

let loads = 0;

/** `lines` as `main.bean`, ending in a comment of its own, so no load is answered from the snapshot cache. */
const load = (lines: string[]) =>
  parseLedgerFiles(
    { "main.bean": `${lines.join("\n")}\n; load ${(loads += 1)}\n` },
    "main.bean",
  );

/**
 * Load `sized(n)` as `main.bean`, refused unless it takes at most what
 * `grown` allows over `sized(n / SCALE)`.
 */
async function timedLoad(
  label: string,
  n: number,
  sized: (n: number) => string[],
) {
  const [small, full] = [sized(Math.floor(n / SCALE)), sized(n)];
  const { value, ms, limit } = await grown(
    () => load(small),
    () => load(full),
  );
  if (ms >= limit) {
    throw new Error(
      `${label} took ${ms.toFixed(0)} ms (64 times a sixteenth of the lines: ${limit.toFixed(0)} ms)`,
    );
  }
  console.log(
    `✓ ${label} loads in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times a sixteenth of the lines)`,
  );
  return value;
}

export async function verifyRefusedLineScale(): Promise<void> {
  const N = 20_000;
  const refused = await timedLoad(`${N} lines of \`x usd\``, N, (n) => [
    ...FUNDED,
    ...Array.from({ length: n }, () => "x usd"),
  ]);
  ok(refused.errors.length >= N);

  const imported = await timedLoad(
    "5,000 refused imports after 10,000 booked rows",
    5_000,
    (n) => [
      ...FUNDED,
      "",
      ...Array.from({ length: 3 * n }, (_, i) => [
        `2026-09-01 * "Shop ${i % 97}" "row ${i}"${i < 2 * n ? "" : " usd"}`,
        "  Expenses:Food  1.25 USD",
        "  Equity:Opening",
        "",
      ]).flat(),
    ],
  );
  ok(imported.errors.length >= 5_000);

  const pasted = await timedLoad(`${N} pasted CSV rows`, N, (n) => [
    ...FUNDED,
    "",
    ...Array.from({ length: n }, (_, i) => `2026-08-30,COFFEE SHOP ${i},-1.50`),
  ]);
  ok(pasted.errors.length > 0);
}
