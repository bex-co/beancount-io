import type { BeancountError, QueryResult } from "@rustledger/wasm";
import {
  asLoadErrors,
  asParseErrors,
  asQueryResult,
  compatModule,
} from "@/foundation/rustledger/engine-compat";
import type { RustledgerModule } from "@/foundation/rustledger/loader";
import { scaled } from "./growth";

/**
 * w6/m14: 0.25 reports findings in shapes the stock rewrites were not checked
 * against; the shim hands them 0.24's. The live engine's side is
 * `scripts/verify-rustledger.ts`.
 */
const error = (fields: Partial<BeancountError>): BeancountError => ({
  message: "",
  code: null,
  phase: "validate",
  hint: null,
  file: "main.bean",
  line: 1,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
  ...fields,
});

const shape = (errors: BeancountError[]) =>
  errors.map(({ code, file, line, message }) => [code, file, line, message]);

describe("asLoadErrors", () => {
  it("summarizes a file's located parse errors once, unlocated", () => {
    expect(
      shape(
        asLoadErrors([
          error({ code: "P0012", phase: "parse", line: 3, message: "a" }),
          error({ code: "P0012", phase: "parse", line: 7, message: "b" }),
          error({
            code: "E1001",
            line: 9,
            message: "Account X was never opened",
          }),
        ]),
      ),
    ).toEqual([
      ["LOAD", null, null, "parse errors in main.bean"],
      ["E1001", "main.bean", 9, "Account X was never opened"],
    ]);
  });

  it("reads a refused sale and an interpolation failure as 0.24's unlocated BOOK", () => {
    const message =
      'No matching lot for QAV in Assets:Broker (2026-11-04, "later")';
    expect(
      shape(
        asLoadErrors([
          error({ code: "E4001", line: 15, message }),
          error({
            code: "BOOK",
            line: 11,
            message: 'interpolation failed: x (2026-08-31, "sell")',
          }),
        ]),
      ),
    ).toEqual([
      ["BOOK", null, null, message],
      ["BOOK", null, null, 'interpolation failed: x (2026-08-31, "sell")'],
    ]);
  });

  it("drops the checks a service rule already makes as stock does", () => {
    expect(
      asLoadErrors([
        error({
          code: "E2006",
          message: "Duplicate balance assertion with different amounts",
        }),
        error({ code: "E5004" }),
        error({ code: "E2005" }),
        error({
          code: "PLUGIN",
          message: "Duplicate entry: 2026-01-01 price HOOL",
        }),
        error({
          code: "PLUGIN",
          message: "Invalid price vs. proceeds/gains: x",
        }),
        // `inactivePads`, for either account of the pad (w31-routine/659).
        error({
          code: "E1003",
          message:
            "Pad target account A:B is inactive on 2026-01-10 (closed on 2026-01-05)",
        }),
        error({
          code: "E1003",
          message:
            "Pad source account C:D is inactive on 2026-01-10 (closed on 2026-01-05)",
        }),
      ]),
    ).toEqual([]);
    // A duplicated transaction keeps the engine's error.
    expect(
      asLoadErrors([
        error({ code: "PLUGIN", message: 'Duplicate entry: 2026-01-06 "dup"' }),
      ]),
    ).toHaveLength(1);
  });

  // Read as a parse error, it failed every query over a ledger whose option
  // lines BQL's copy repeats: a deprecated name beside a pad (w6/m14).
  it("files a refused or repeated option under no phase", () => {
    const option = error({
      code: "E7004",
      phase: "parse",
      file: "main.bean",
      line: 2,
      message: "Renamed to 'tolerance_multiplier'.",
    });
    const syntax = error({ code: "LOAD", phase: "parse" });
    expect(asLoadErrors([option, syntax])).toEqual([
      { ...option, phase: null },
      syntax,
    ]);
  });

  it("words an account used before its open as 0.24 did", () => {
    expect(
      asLoadErrors([
        error({
          code: "E1001",
          message:
            "Account A:B is inactive on 2026-01-02 (not opened until 2026-01-03)",
        }),
        error({
          code: "E1001",
          message:
            "Pad target account A:B is inactive on 2026-01-02 (not opened until 2026-01-03)",
        }),
        error({
          code: "E1001",
          message:
            "Pad source account C:D is inactive on 2026-01-02 (not opened until 2026-01-03)",
        }),
      ]).map((found) => found.message),
    ).toEqual([
      "Account A:B used on 2026-01-02 but not opened until 2026-01-03",
      "Pad target account A:B was never opened",
      // w31-routine/659: `pre-open-uses.ts` reads it as the target's.
      "Pad source account C:D was never opened",
    ]);
  });

  it("unlocates an error on a plugin's directive with 0.24's note", () => {
    const [found] = asLoadErrors([
      error({
        code: "E2001",
        file: "<check_closing>",
        line: 0,
        message: "Balance failed",
      }),
    ]);
    expect(found?.file).toBeNull();
    expect(found?.message).toMatch(
      /^Balance failed\n {2}note: directive was synthesized/u,
    );
  });

  it("says a plugin's use before the open in 0.24's words, as a written one's (w6/m14)", () => {
    const [found] = asLoadErrors([
      error({
        code: "E1001",
        file: "<check_closing>",
        line: 0,
        message:
          "Account A:B is inactive on 2026-01-02 (not opened until 2026-01-03)",
      }),
    ]);
    expect(found?.file).toBeNull();
    expect(found?.message).toMatch(
      /^Account A:B used on 2026-01-02 but not opened until 2026-01-03\n {2}note: /u,
    );
  });

  it("reads check_drained's balance on the close line as a plugin's", () => {
    const files = {
      "main.bean": "2026-01-01 open A:B\n2026-02-01 close A:B\n",
    };
    const [drained] = asLoadErrors(
      [error({ code: "E2001", line: 2, message: "Balance failed" })],
      files,
    );
    expect(drained?.line).toBeNull();
    const [written] = asLoadErrors(
      [error({ code: "E2001", line: 1, message: "Balance failed" })],
      files,
    );
    expect(written?.line).toBe(1);
  });

  it.each([
    ["2026-01-05", 1],
    // A date the lexer reads unpadded or with slashes (w6/m14).
    ["2026-1-5", 2],
    ["2026/01/05", 2],
  ])(
    "places two blank postings' E3002 on the first line of a transaction dated %s",
    (date, line) => {
      const opened = line === 2 ? "2026-01-01 open A:B\n" : "";
      const files = {
        "main.bean": `${opened}${date} * "lunch"\n  A:B  10 USD\n  A:C\n  A:D\n`,
      };
      const [found] = asLoadErrors(
        [
          error({
            code: "E3002",
            line: line + 3,
            message: "Transaction has 2 postings",
          }),
        ],
        files,
      );
      expect(found?.line).toBe(line);
    },
  );

  // A file of thousands of failed balances split once per error took four
  // seconds on every query of a cached ledger (w6/m14).
  it("reads each error's line in time linear in the errors and the file", async () => {
    const { ms, limit } = await scaled(8_000, (size) => {
      const lines = Array.from(
        { length: size },
        (_, at) => `2026-01-01 balance A:B ${at} USD`,
      );
      asLoadErrors(
        lines.flatMap((_, at) => [
          error({ code: "E2001", line: at + 1, message: "Balance failed" }),
          error({ code: "E3002", line: at + 1, message: "two postings" }),
        ]),
        { "main.bean": lines.join("\n") },
      );
    });
    expect(ms).toBeLessThan(limit);
  });

  it("reads an include it cannot read as 0.24's unlocated LOAD", () => {
    expect(
      shape(
        asLoadErrors([
          error({
            code: "E0004",
            phase: "parse",
            line: 1,
            message: "failed to read included file x.bean: not found",
          }),
        ]),
      ),
    ).toEqual([["LOAD", null, null, "failed to read file x.bean: not found"]]);
  });
});

describe("asParseErrors", () => {
  it("keeps the first syntax error of each line, as stock's parser stops there", () => {
    expect(
      shape(
        asParseErrors([
          error({ code: "P0012", phase: "parse", line: 3, message: "first" }),
          error({ code: "P0012", phase: "parse", line: 3, message: "second" }),
          error({ code: "P0012", phase: "parse", line: 4, message: "third" }),
        ]),
      ),
    ).toEqual([
      ["P0012", "main.bean", 3, "first"],
      ["P0012", "main.bean", 4, "third"],
    ]);
  });

  // w23-routine/534: beside a syntax error the cycle was listed twice, once
  // with the file the service made for a glob in its message.
  it("places no include cycle, which the load reports itself", () => {
    const message =
      'Duplicate filename parsed: "main.bean" (include cycle: main.bean -> \0include-glob-0 -> main.bean)';
    expect(
      shape(asParseErrors([error({ file: "\0include-glob-0", message })])),
    ).toEqual([[null, null, null, message]]);
  });
});

describe("asQueryResult", () => {
  it("answers a query with columns without the load's errors, keeping its own (w6/m14)", () => {
    const load = [
      error({ code: "E2001", message: "Balance failed for Assets:A" }),
      error({ code: "E1001", message: "Account Assets:B was never opened" }),
    ];
    const own = error({ phase: "query", message: "type error in row 3" });
    const answered = (errors: BeancountError[]) =>
      asQueryResult(
        {
          columns: [{ name: "n" }],
          rows: [[1]],
          errors,
        } as unknown as QueryResult,
        () => load,
      ).errors;
    expect(answered([...load])).toEqual([]);
    expect(answered([load[1]!, load[0]!])).toEqual([]);
    expect(answered([...load, own])).toEqual([own]);
    const refused = {
      columns: [],
      rows: [],
      errors: [error({})],
    } as unknown as QueryResult;
    expect(asQueryResult(refused, () => [])).toEqual(refused);
  });

  it("keeps a failed query's own errors, not the load errors 0.25 lists first (w6/m14)", () => {
    const load = [
      error({ code: "E2001", message: "Balance failed for Assets:A" }),
      error({ code: "E3001", message: "Transaction does not balance" }),
    ];
    const own = error({ message: "syntax error at position 12" });
    const failed = {
      columns: [],
      rows: [],
      errors: [...load, own],
    } as unknown as QueryResult;
    expect(asQueryResult(failed, () => load).errors).toEqual([own]);
    // Only the load errors: nothing of the query's own to keep them from.
    const bare = {
      columns: [],
      rows: [],
      errors: load,
    } as unknown as QueryResult;
    expect(asQueryResult(bare, () => load)).toBe(bare);
    // In any order, and some of them alone.
    for (const listed of [
      [load[1], own],
      [load[1], own, load[0]],
    ]) {
      const some = {
        columns: [],
        rows: [],
        errors: listed,
      } as unknown as QueryResult;
      expect(asQueryResult(some, () => load).errors).toEqual([own]);
    }
  });
});

describe("compatModule's ledgers", () => {
  const loaded = () => {
    let reads = 0;
    const ledger = {
      getErrors: () => {
        reads += 1;
        return [
          error({
            code: "E1001",
            message:
              "Account A:B is inactive on 2026-01-02 (not opened until 2026-01-03)",
          }),
        ];
      },
      query: () => ({ columns: ["x"], rows: [], errors: [] }),
    };
    const mod = compatModule({
      Ledger: { fromFiles: () => ledger },
    } as unknown as RustledgerModule);
    return {
      ledger: mod.Ledger.fromFiles({ "main.bean": "" }, "main.bean"),
      reads: () => reads,
    };
  };

  // The service reads a cached ledger's errors on every query (w6/m14).
  it("converts a ledger's errors once, handing each read its own list", () => {
    const { ledger, reads } = loaded();
    const first = ledger.getErrors();
    first.pop();
    const second = ledger.getErrors();
    expect(reads()).toBe(1);
    expect(shape(second)).toEqual([
      [
        "E1001",
        "main.bean",
        1,
        "Account A:B used on 2026-01-02 but not opened until 2026-01-03",
      ],
    ]);
  });
});
