/**
 * A ledger that repeats `plugin` or `option "documents"` lines, on the live
 * engine through the request path. Each `plugin` line is a pass over the
 * whole stream, and each documents line walks its root again, so a load runs
 * at most the declarations under their limits
 * (`plugin-declarations.ts`, `document-discovery.ts`).
 *
 * Each load is timed against the same ledger with the lines past the limits
 * written as comments: the same passes and roots, the same size. A load that
 * runs only the declarations under the limits takes about as long; one that
 * runs every line takes dozens of times as long.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, ok } from "node:assert";
import type { FileMap } from "@rustledger/wasm";
import { MAX_DOCUMENTS_ROOTS } from "@/foundation/rustledger/document-discovery";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { MAX_PLUGIN_DECLARATIONS } from "@/foundation/rustledger/plugin-declarations";

/** The most a load may take: this many times the load at the limits, plus `SLACK_MS`. */
const MAX_RATIO = 4;
const SLACK_MS = 500;
const RUNS = 3;

let loads = 0;

/** `files` with a comment of its own, so no load is answered from the snapshot cache. */
const fresh = (files: FileMap, entryPoint: string): FileMap => ({
  ...files,
  [entryPoint]: `${files[entryPoint]}; load ${(loads += 1)}\n`,
});

/**
 * The fastest of {@link RUNS} loads, in the time each ran: the process's CPU
 * time, or the wall clock when less (as `__tests__/growth.ts` reads a run),
 * with the last load's value.
 */
async function fastest<T>(load: () => Promise<T>) {
  let ms = Infinity;
  let value: T | undefined;
  for (let run = 0; run < RUNS; run += 1) {
    const cpu = process.cpuUsage();
    const started = performance.now();
    value = await load();
    const wall = performance.now() - started;
    const { user, system } = process.cpuUsage(cpu);
    ms = Math.min(ms, wall, (user + system) / 1000);
  }
  return { ms, value: value! };
}

/** Load `files` and `atLimits`, refused unless `files` takes at most {@link MAX_RATIO} times as long. */
async function timedAgainst(
  label: string,
  files: FileMap,
  atLimits: FileMap,
  repoPaths?: readonly string[],
) {
  const load = (map: FileMap) =>
    parseLedgerFiles(fresh(map, "main.bean"), "main.bean", { repoPaths });
  await load(atLimits);
  const limit = MAX_RATIO * (await fastest(() => load(atLimits))).ms + SLACK_MS;
  const { ms, value } = await fastest(() => load(files));
  if (ms >= limit) {
    throw new Error(
      `${label} took ${ms.toFixed(0)} ms (${MAX_RATIO} times the load at the limits, plus ${SLACK_MS} ms: ${limit.toFixed(0)} ms)`,
    );
  }
  console.log(`✓ ${label} loads in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms`);
  return value;
}

const BODY = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Equity:Opening",
  ...Array.from({ length: 1_000 }, (_, i) => [
    "",
    `2026-02-01 * "Shop" "row ${i}"`,
    "  Expenses:Food  1.25 USD",
    "  Assets:Cash",
  ]).flat(),
];

const lines = (count: number, name: string) =>
  Array.from({ length: count }, () => `plugin "${name}"`);

export async function verifyRepeatedPluginLines(): Promise<void> {
  const files: FileMap = {
    "main.bean": [
      ...lines(15_000, "beancount.plugins.auto_accounts"),
      ...lines(15_000, "fava.plugins.link_documents"),
      'include "more.bean"',
      ...BODY,
      "",
    ].join("\n"),
    "more.bean": [
      ...lines(5_000, "beancount.plugins.auto_accounts"),
      ...lines(5_000, "fava.plugins.link_documents"),
      // Wrong: an error on the line after every emptied one.
      "2026-03-01 balance Assets:Cash  0 USD",
      "",
    ].join("\n"),
  };
  // The same files, each declaration past the first 64 a comment.
  let kept = 0;
  const comment = (text: string) =>
    text
      .split("\n")
      .map((line) =>
        line.startsWith("plugin") && (kept += 1) > MAX_PLUGIN_DECLARATIONS
          ? `;${line}`
          : line,
      )
      .join("\n");
  const atLimits: FileMap = {
    "main.bean": comment(files["main.bean"]!),
    "more.bean": comment(files["more.bean"]!),
  };
  const capped = await timedAgainst(
    "20,000 auto_accounts and 20,000 link_documents lines, a quarter included",
    files,
    atLimits,
  );
  deepStrictEqual(
    capped.errors.map(({ code, file, line }) => ({ code, file, line })),
    [
      { code: "E2001", file: "more.bean", line: 10_001 },
      {
        code: "TS_PLUGIN_PASSES_LIMIT",
        file: "main.bean",
        line: MAX_PLUGIN_DECLARATIONS + 1,
      },
    ],
  );
  ok(
    capped.errors[1]!.message.startsWith(
      `Plugin declarations not run: ${40_000 - MAX_PLUGIN_DECLARATIONS}.`,
    ),
  );
  // What the declarations kept do is what they did alone.
  const alone = await parseLedgerFiles(atLimits, "main.bean");
  deepStrictEqual(capped.directives, alone.directives);
  deepStrictEqual(capped.errors.slice(0, 1), alone.errors);
}

export async function verifyRepeatedDocumentsRoots(): Promise<void> {
  const repoPaths = [
    "main.bean",
    ...Array.from(
      { length: 1_000 },
      (_, i) =>
        `documents/Assets/Cash/2026-03-${String((i % 28) + 1).padStart(2, "0")}.receipt-${i}.pdf`,
    ),
  ];
  const roots = (count: number, commented = 0) =>
    Array.from(
      { length: count + commented },
      (_, i) => `${i < count ? "" : ";"}option "documents" "documents"`,
    );
  const files = { "main.bean": [...roots(2_048), ...BODY, ""].join("\n") };
  const atLimits = {
    "main.bean": [
      ...roots(MAX_DOCUMENTS_ROOTS, 2_048 - MAX_DOCUMENTS_ROOTS),
      ...BODY,
      "",
    ].join("\n"),
  };
  const capped = await timedAgainst(
    "2,048 documents roots over 1,000 files",
    files,
    atLimits,
    repoPaths,
  );
  const documents = capped.directives.filter(({ type }) => type === "document");
  // Stock files a document once for each declaration of its root.
  deepStrictEqual(documents.length, MAX_DOCUMENTS_ROOTS * 1_000);
  deepStrictEqual(
    capped.errors.map(({ code, line }) => ({ code, line })),
    [{ code: "TS_DOCUMENTS_ROOTS_LIMIT", line: MAX_DOCUMENTS_ROOTS + 1 }],
  );

}
