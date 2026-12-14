/**
 * Glob includes load the files Beancount loads for them, on the live engine
 * through the real parse (w31-routine/247). Beancount expands an include with
 * Python's `glob.glob(pattern, recursive=True)`: `*`, `?` and `[…]` match
 * inside one path part, and only a `**` that is a whole part spans folders.
 * rustledger 0.24 expands it itself, its `*` and `?` matching `/` too, and
 * refuses a `**` inside a part. `parseableFiles` hands the engine each glob
 * include as the files Python's glob gives (`glob-includes.ts`).
 *
 * The files, balances and errors below are stock beancount 3.2.3's on the
 * same trees, at its lines; `source-files` (`collectSourceFiles`) lists the
 * files that load.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { FileMap } from "@rustledger/wasm";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { collectSourceFiles } from "@/foundation/rustledger/file-map-loader";
import { loadRustledger } from "@/foundation/rustledger/loader";

const MAIN = ["2026-01-01 open Assets:Cash USD", "2026-01-01 open Expenses:Food"];

/** `main.bean` including each target from line 3, and a transaction per path. */
function tree(includes: string[], paths: string[]): FileMap {
  const files: FileMap = {
    "main.bean": [
      ...MAIN,
      ...includes.map((target) => `include "${target}"`),
      "",
    ].join("\n"),
  };
  for (const path of paths) {
    files[path] =
      `2026-01-05 * "${path}"\n  Expenses:Food  1.00 USD\n  Assets:Cash\n`;
  }
  return files;
}

interface Read {
  errors: string[];
  loaded: string[];
  sources: string[];
  food: string[];
}

/** What loads from `files`, its errors, and what Expenses:Food holds. */
async function read(files: FileMap): Promise<Read> {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const food = await queryLedgerFilesResult(
    files,
    "main.bean",
    "SELECT sum(number) WHERE account = 'Expenses:Food'",
  );
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => `${error.file}:${error.line} ${error.message}`)
      .sort(),
    loaded: snapshot.directives
      .flatMap((directive) =>
        directive.type === "transaction" ? [directive.narration ?? ""] : [],
      )
      .sort(),
    sources: collectSourceFiles(files, "main.bean"),
    food: food.rows.map((row) => row.map(String).join(" ")),
  };
}

const loads = (paths: string[], errors: string[] = []): Read => ({
  errors,
  loaded: [...paths].sort(),
  sources: ["main.bean", ...paths].sort(),
  food: [paths.length === 0 ? "null" : `${paths.length}.00`],
});
const unmatched = (pattern: string): Read =>
  loads(
    [],
    [`main.bean:3 include pattern "${pattern}" does not match any files`],
  );

export async function verifyGlobIncludes(): Promise<void> {
  // The raw engine's `*` matches `/`. Once it matches within one path part
  // and spans folders only for a whole-part `**`, as Python's glob does,
  // check the rows below against it and drop withGlobIncludesListed.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    tree(["txns/*.bean"], ["txns/a.bean", "txns/2025/q1/b.bean"]),
    "main.bean",
  );
  const rawCount = raw.directiveCount();
  raw.free();
  deepStrictEqual(
    rawCount,
    4,
    `the raw engine's include "txns/*.bean" no longer loads txns/2025/q1/b.bean (got ${rawCount} directives); check its globs against Python's, then drop the w31-routine/247 rewrite`,
  );

  const deep = ["txns/a.bean", "txns/2025/q1/b.bean"];
  const nested = ["txns/a.bean", "txns/sub/b.bean"];
  const expected: Array<[string, FileMap, Read]> = [
    ["txns/*.bean", tree(["txns/*.bean"], deep), loads(["txns/a.bean"])],
    ["t*.bean", tree(["t*.bean"], deep), unmatched("t*.bean")],
    ["txns?a.bean", tree(["txns?a.bean"], deep), unmatched("txns?a.bean")],
    [
      "txns/2**/*.txt, which reaches nothing",
      tree(["txns/2**/*.txt"], deep),
      unmatched("txns/2**/*.txt"),
    ],
    [
      "t/**/b.bean (a `**/` is whole folders)",
      tree(["t/**/b.bean"], ["t/q1/ab.bean", "t/q1/b.bean"]),
      loads(["t/q1/b.bean"]),
    ],
    [
      "t/*.* (no hidden name)",
      tree(["t/*.*"], ["t/x.bean", "t/.old.bean"]),
      loads(["t/x.bean"]),
    ],
    [
      "txns/*.bean and txns/archive/*.bean",
      tree(
        ["txns/*.bean", "txns/archive/*.bean"],
        ["txns/2026.bean", "txns/archive/2025.bean"],
      ),
      loads(["txns/2026.bean", "txns/archive/2025.bean"]),
    ],
    ["txns/**.bean", tree(["txns/**.bean"], nested), loads(["txns/a.bean"])],
    [
      "txns/2**/*.bean",
      tree(
        ["txns/2**/*.bean"],
        ["txns/2026/a.bean", "txns/2025/c.bean", "txns/2026/q1/b.bean"],
      ),
      loads(["txns/2025/c.bean", "txns/2026/a.bean"]),
    ],
    ["txns/**/*.bean (control)", tree(["txns/**/*.bean"], nested), loads(nested)],
    [
      "txns/a.bean (control)",
      tree(["txns/a.bean"], nested),
      loads(["txns/a.bean"]),
    ],
    ["*s/a.bean (control)", tree(["*s/a.bean"], nested), loads(["txns/a.bean"])],
    [
      "a hidden file under txns/*.bean (control)",
      tree(["txns/*.bean"], ["txns/a.bean", "txns/.old/c.bean"]),
      loads(["txns/a.bean"]),
    ],
    [
      "a file a glob reads again (control)",
      tree(["txns/a.bean", "txns/*.bean"], ["txns/a.bean"]),
      loads(["txns/a.bean"], ['null:null Duplicate filename parsed: "txns/a.bean"']),
    ],
  ];
  for (const [label, files, stock] of expected) {
    const found = await read(files);
    deepStrictEqual(
      found,
      stock,
      `include "${label}" loads as stock loads it (got ${JSON.stringify(found)})`,
    );
  }

  // The QA ledger's probe: a balance in a.bean that a file in a folder under
  // the glob must not count toward.
  const balance = await parseLedgerFiles(
    {
      "main.bean": `${MAIN.join("\n")}\ninclude "qa/*.bean"\n`,
      "qa/a.bean": [
        "2026-01-01 open Expenses:Qa:Glob USD",
        '2026-01-05 * "glob top"',
        "  Expenses:Qa:Glob  3.00 USD",
        "  Assets:Cash",
        "2026-01-06 balance Expenses:Qa:Glob  3.00 USD",
        "",
      ].join("\n"),
      "qa/sub/b.bean": [
        '2026-01-05 * "glob nested"',
        "  Expenses:Qa:Glob  4.00 USD",
        "  Assets:Cash",
        "",
      ].join("\n"),
    },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    balance.errors.map((error) => error.message),
    [],
    "a file in a folder under qa/*.bean counts in no balance",
  );

  // w31-routine/560: a multiline custom directive whose closing line starts
  // with `include "` parses cleanly without NUL / `[*]` corruption, and
  // recovered glob includes expand through `withGlobIncludesListed`.
  const multilineCustom = await parseLedgerFiles(
    {
      "main.bean":
        '2026-08-30 custom "memo" "first\ninclude " 2 * 3 "second"\n2026-08-31 custom "memo" "first\ninclude " ; * "\n',
    },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    multilineCustom.errors,
    [],
    "multiline custom directives closing on `include \"` must parse cleanly",
  );
  deepStrictEqual(
    multilineCustom.directives,
    [
      {
        type: "custom",
        date: "2026-08-30",
        custom_type: "memo",
        values: [
          { type: "string", value: "first\ninclude " },
          { type: "int", value: "6" },
          { type: "string", value: "second" },
        ],
      },
      {
        type: "custom",
        date: "2026-08-31",
        custom_type: "memo",
        values: [{ type: "string", value: "first\ninclude " }],
      },
    ],
    "multiline custom directive values must match stock Beancount",
  );

  const recoveredUnmatched = await parseLedgerFiles(
    { "main.bean": '// include "qa-20261214/**.bean"\n' },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    recoveredUnmatched.errors
      .filter((error) => error.code === "LOAD")
      .map((error) => `${error.file}:${error.line} ${error.message}`),
    ['main.bean:1 include pattern "qa-20261214/**.bean" does not match any files'],
    "recovered `// include \"qa-20261214/**.bean\"` must report unmatched pattern via withGlobIncludesListed",
  );

  const recoveredGlob = await parseLedgerFiles(
    {
      "main.bean": `${MAIN.join("\n")}\n#review include "txns/*.bean"\n`,
      "txns/a.bean":
        '2026-01-05 * "top"\n  Expenses:Food  1.00 USD\n  Assets:Cash\n',
      "txns/sub/b.bean":
        '2026-01-05 * "nested"\n  Expenses:Food  2.00 USD\n  Assets:Cash\n',
      "txns/.hidden.bean":
        '2026-01-05 * "hidden"\n  Expenses:Food  4.00 USD\n  Assets:Cash\n',
    },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    recoveredGlob.directives.flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration ?? ""] : [],
    ),
    ["top"],
    "recovered `#review include \"txns/*.bean\"` must not load nested or hidden files",
  );

  console.log(
    "✓ a glob include loads the files Beancount's glob gives it, and no other (w31-routine/247, w31-routine/560)",
  );
}
