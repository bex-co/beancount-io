import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { DirectiveJson, LedgerOptions } from "@rustledger/wasm";
import { MAX_GENERATED_COPIES } from "../copy-budget";
import { applyPlugins, MAX_PLUGIN_ERRORS } from "../index";
import { isGeneratedDirective, seedDirectiveSourceIds } from "../provenance";
import { buildEntryIdMap } from "../../entry-hash";

const AMORTIZE = "fava.plugins.amortize_over";
const FORECAST = "fava.plugins.forecast";
const LIMIT_NOTE = "Plugins can generate at most 100000 entries in one ledger.";

/** A balanced transaction, dated early enough that every copy is due. */
function txn(narration: string, months?: number, flag = "*"): DirectiveJson {
  return {
    type: "transaction",
    date: "1900-01-01",
    flag,
    narration,
    tags: [],
    links: [],
    meta: months === undefined ? undefined : { amortize_months: `${months}` },
    postings: [
      {
        account: "Assets:Prepaid",
        units: { number: "-1200.00", currency: "USD" },
      },
      {
        account: "Expenses:Insurance",
        units: { number: "1200.00", currency: "USD" },
      },
    ],
  } as DirectiveJson;
}

const template = (name: string, marker: string, months?: number) =>
  txn(`${name} [${marker}]`, months, "#");

/** Run `plugins` over `entries`, each on its own line of main.bean. */
function run(plugins: string[], entries: DirectiveJson[]) {
  const ids = buildEntryIdMap(entries);
  seedDirectiveSourceIds(
    entries,
    new Map(
      entries.map((entry, index) => [
        ids.get(entry)!,
        { filename: "main.bean", lineno: index + 1 },
      ]),
    ),
  );
  const result = applyPlugins(plugins, entries, {} as LedgerOptions, {
    today: "2099-01-01",
  });
  return {
    ...result,
    copies: result.directives.filter(isGeneratedDirective).length,
    names: (narration: RegExp) =>
      result.directives.filter(
        (entry) =>
          entry.type === "transaction" && narration.test(entry.narration ?? ""),
      ).length,
  };
}

describe("the ledger-wide budget for generated entries", () => {
  it("is the number bea's plugins keep", () => {
    for (const plugin of ["amortize_over", "forecast"]) {
      const source = readFileSync(
        join(
          __dirname,
          `../../../../../../../cli/src/fava/plugins/${plugin}.py`,
        ),
        "utf8",
      );
      const limit = /^MAX_GENERATED_COPIES = ([\d_]+)$/mu.exec(source)?.[1];
      expect(Number(limit?.replaceAll("_", ""))).toBe(MAX_GENERATED_COPIES);
    }
  });

  it("holds across chained amortize_over passes, with one error per pass that stopped", () => {
    const { copies, errors, directives } = run(
      [AMORTIZE, AMORTIZE, AMORTIZE],
      [txn("Insurance", 1200)],
    );
    // 1,200 copies, 82 of them split into 1,200 more; 1,118 stay as they are.
    expect(copies).toBe(82 * 1200 + 1118);
    expect(directives).toHaveLength(copies);
    expect(errors).toEqual([
      expect.objectContaining({
        code: "TS_AMORTIZE_TRANSACTION_FAILED",
        message: `Transactions not amortized: 1118. ${LIMIT_NOTE}`,
        file: "main.bean",
        line: 1,
      }),
      expect.objectContaining({
        code: "TS_AMORTIZE_TRANSACTION_FAILED",
        message: `Transactions not amortized: ${copies}. ${LIMIT_NOTE}`,
      }),
    ]);
  });

  it("holds from a forecast pass into an amortize_over one", () => {
    const { copies, errors } = run(
      [FORECAST, AMORTIZE],
      [template("Rent", "MONTHLY REPEAT 1000 TIMES", 100)],
    );
    // 1,000 occurrences leave 99,000 copies: 990 of them split into 100.
    expect(copies).toBe(990 * 100 + 10);
    expect(errors.map((error) => error.message)).toEqual([
      `Transactions not amortized: 10. ${LIMIT_NOTE}`,
    ]);
  });

  it("expands the templates that fit one forecast pass and keeps the rest as written", () => {
    const { copies, errors, names } = run(
      [FORECAST],
      Array.from({ length: 10 }, (_, index) =>
        template(`T${index}`, "DAILY REPEAT 40000 TIMES"),
      ),
    );
    expect(copies).toBe(80_000);
    expect([names(/^T0$/u), names(/^T1$/u), names(/\[DAILY/u)]).toEqual([
      40_000, 40_000, 8,
    ]);
    expect(errors).toEqual([
      expect.objectContaining({
        code: "TS_FORECAST_TEMPLATE_FAILED",
        message: `Forecast templates not expanded: 8. ${LIMIT_NOTE}`,
        file: "main.bean",
        line: 3,
      }),
    ]);
  });

  it("stops at the first entry that does not fit, in later passes too", () => {
    const { copies, errors, names } = run(
      [FORECAST, AMORTIZE],
      [
        template("A", "DAILY REPEAT 40000 TIMES"),
        template("B", "DAILY REPEAT 40000 TIMES"),
        template("C", "DAILY UNTIL 2009-01-01"),
        template("D", "DAILY REPEAT 2 TIMES"),
        txn("E", 2),
      ],
    );
    expect(copies).toBe(80_000);
    expect(names(/^(?:C|D) \[DAILY|^E$/u)).toBe(3);
    expect(errors.map((error) => error.message)).toEqual([
      `Forecast templates not expanded: 2. ${LIMIT_NOTE}`,
      `Transactions not amortized: 1. ${LIMIT_NOTE}`,
    ]);
  });

  it("leaves ordinary use whole: a century of days, or 100 items over 120 months", () => {
    const daily = run([FORECAST], [template("T", "DAILY REPEAT 40000 TIMES")]);
    expect([daily.copies, daily.errors]).toEqual([40_000, []]);
    const items = run(
      [AMORTIZE],
      Array.from({ length: 100 }, (_, index) => txn(`Item ${index}`, 120)),
    );
    expect([items.copies, items.errors]).toEqual([12_000, []]);
  });

  it("counts only the copies dated up to today", () => {
    const upcoming = Array.from({ length: 200 }, (_, index) => ({
      ...txn(`Item ${index}`, 1200),
      date: "2098-12-31",
    }));
    // 200 x 1,200 periods, of which one each is due.
    const { copies, errors } = run([AMORTIZE], upcoming);
    expect([copies, errors]).toEqual([200, []]);
  });

  it("lists a bounded number of plugin errors and counts the rest", () => {
    const { errors } = run(
      [FORECAST, AMORTIZE, AMORTIZE],
      [template("T", "DAILY REPEAT 6000 TIMES", 0)],
    );
    expect(errors).toHaveLength(MAX_PLUGIN_ERRORS + 1);
    expect(errors.at(-1)).toMatchObject({
      message: `Plugin errors not listed: ${12_000 - MAX_PLUGIN_ERRORS}.`,
      phase: "plugin",
      severity: "error",
    });
  });
});
