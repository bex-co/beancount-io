/**
 * An `include` or `plugin` with anything but a `;` comment after its strings,
 * on the live engine through the real parse (w31-routine/286). Stock 3.2.3's grammar
 * takes one quoted path after `include`, and a module's name and an optional
 * configuration after `plugin`, then the line's end. Anything else is its
 * syntax error or its lexer's `Invalid token`, and stock drops the statement:
 * `bean-check`, `bea check` and Fava load no file for `include "sub.bean"
 * "sub2.bean"` or `include "sub.bean" # archived`, and run no plugin for
 * `plugin "…" extra`. rustledger 0.24.0 loaded the file and ran the plugin,
 * so the file's entries counted in every hosted balance.
 *
 * The errors below are stock's on the same text, at stock's lines; the
 * service adds what to write after the colon. An account the refused plugin
 * would have opened is stock's `Invalid reference to unknown account`, in the
 * engine's words.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";

/** The note's QA ledger, cut to what its repro reads: `Assets:Cash` is 49.75 USD. */
const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Groceries",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
];
/** The note's probe file: loading it fails its balance, which makes the load visible. */
const PROBE = [
  '2026-08-31 * "qa-20261203-r7 grocery"',
  "  Expenses:Food:Groceries  10.00 USD",
  "  Assets:Cash",
  "",
  "2026-09-01 balance Assets:Cash 49.75 USD",
  "",
].join("\n");

/** The errors a load of `main.bean` with `line` after the funded ledger reads, by file and line. */
async function load(line: string, files: Record<string, string> = {}) {
  const snapshot = await parseLedgerFiles(
    {
      "main.bean": [...FUNDED, line, ""].join("\n"),
      "probe.bean": PROBE,
      ...files,
    },
    "main.bean",
    { today: "2099-01-01" },
  );
  return snapshot.errors
    .filter((error) => error.severity === "error")
    .map((error) => `${error.file}:${error.line} ${error.message.split(":")[0]}`)
    .sort();
}

export async function verifyRefusedStatements(): Promise<void> {
  // The raw engine loads the file of an include stock refuses. Once it
  // refuses it as stock does, drop `withoutRefusedStatements`'s `include` and
  // `plugin` (`parseable-files.ts`).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    {
      "main.bean": [...FUNDED, 'include "probe.bean" "other.bean"', ""].join(
        "\n",
      ),
      "probe.bean": PROBE,
    },
    "main.bean",
  );
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    rawNarrations,
    ["fund", "qa-20261203-r7 grocery"],
    "the raw engine refuses an include with a second path now; check it loads nothing, then drop the w31-routine/286 blanking",
  );

  const BALANCE = "probe.bean:5 Balance failed for Assets";
  // The raw engine also loads a standalone indented include with trailing text
  // (w31-routine/604), which stock Beancount 3.2.3 refuses.
  const rawIndented = mod.Ledger.fromFiles(
    {
      "main.bean": [...FUNDED, '  include "probe.bean" extra', ""].join("\n"),
      "probe.bean": PROBE,
    },
    "main.bean",
  );
  const rawIndentedNarrations = rawIndented
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  rawIndented.free();
  deepStrictEqual(
    rawIndentedNarrations,
    ["fund", "qa-20261203-r7 grocery"],
    "the raw engine refuses a standalone indented include with trailing text now; check it loads nothing, then drop the w31-routine/604 blanking",
  );

  deepStrictEqual(
    await load('include "probe.bean"'),
    [BALANCE],
    "control: the include loads the probe file, whose balance fails",
  );
  deepStrictEqual(
    await load('  include "probe.bean"'),
    [
      "main.bean:9 syntax error, unexpected INDENT",
      BALANCE,
    ].sort(),
    "control: a clean standalone indented include still loads the probe file",
  );
  for (const [line, errors] of [
    [
      '  include "probe.bean" extra',
      ["main.bean:9 syntax error, unexpected INDENT", "main.bean:9 Invalid token"],
    ],
    [
      '  include "probe.bean" "other.bean"',
      ["main.bean:9 syntax error, unexpected INDENT"],
    ],
    [
      '  include "probe.bean" # archived',
      ["main.bean:9 syntax error, unexpected INDENT", "main.bean:9 Invalid token"],
    ],
    [
      '  include "p*.bean" extra',
      ["main.bean:9 syntax error, unexpected INDENT", "main.bean:9 Invalid token"],
    ],
    [
      '  includes "probe.bean"',
      ["main.bean:9 syntax error, unexpected INDENT", "main.bean:9 Invalid token"],
    ],
  ] as const) {
    deepStrictEqual(
      await load(line),
      [...errors].sort(),
      `standalone indented \`${line}\` loads no file, beside stock's errors on its line (w31-routine/604)`,
    );
  }
  // Deleting `probe.bean` when `main.bean` only mentions it in a refused
  // standalone indented include must produce no `Included file not found` error
  // (the exact w31-routine/604 live MCP repro).
  const withoutProbe = await parseLedgerFiles(
    {
      "main.bean": [...FUNDED, '  include "probe.bean" extra', ""].join("\n"),
    },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    withoutProbe.errors
      .filter((error) => error.severity === "error")
      .map((error) => `${error.file}:${error.line} ${error.message.split(":")[0]}`)
      .sort(),
    ["main.bean:9 Invalid token", "main.bean:9 syntax error, unexpected INDENT"],
    "deleting an unreferenced file named only by standalone indented `  include \"probe.bean\" extra` adds no LOAD error (w31-routine/604)",
  );
  for (const [line, errors] of [
    [
      'include "probe.bean" "other.bean"',
      ["main.bean:9 syntax error, unexpected STRING, expecting end of file or EOL"],
    ],
    [
      'include "probe.bean" #archived',
      ["main.bean:9 syntax error, unexpected TAG, expecting end of file or EOL"],
    ],
    [
      'include "probe.bean" # archived',
      [
        "main.bean:9 Invalid token",
        "main.bean:9 syntax error, unexpected HASH, expecting end of file or EOL",
      ],
    ],
    [
      'include "probe.bean" // archived',
      [
        "main.bean:9 Invalid token",
        "main.bean:9 syntax error, unexpected SLASH, expecting end of file or EOL",
      ],
    ],
    ['include "probe.bean" archived', ["main.bean:9 Invalid token"]],
    ['include "p*.bean" extra', ["main.bean:9 Invalid token"]],
  ] as const) {
    deepStrictEqual(
      await load(line),
      [...errors].sort(),
      `\`${line}\` loads no file, beside stock's errors on its line (w31-routine/286)`,
    );
  }
  deepStrictEqual(
    await load('include "other.bean"', {
      "other.bean": 'include "probe.bean" archived\n',
    }),
    ["other.bean:1 Invalid token"],
    "an include stock refuses in an included file loads nothing either (w31-routine/286)",
  );
  deepStrictEqual(
    await load('include "probe.bean" ; archived'),
    [BALANCE],
    "control: a ; comment after the path",
  );

  const TEA = ['2026-08-30 * "Tea"', "  Expenses:Food:Tea  5.00 USD", "  Assets:Cash"];
  const plugin = (line: string) => load([line, ...TEA].join("\n"));
  deepStrictEqual(
    await plugin('plugin "beancount.plugins.auto_accounts"'),
    [],
    "control: the plugin opens Expenses:Food:Tea",
  );
  for (const [line, errors] of [
    [
      'plugin "beancount.plugins.auto_accounts" "a" "b"',
      ["main.bean:9 syntax error, unexpected STRING, expecting end of file or EOL"],
    ],
    ['plugin "beancount.plugins.auto_accounts" extra', ["main.bean:9 Invalid token"]],
    [
      'plugin "beancount.plugins.auto_accounts" # auto',
      [
        "main.bean:9 Invalid token",
        "main.bean:9 syntax error, unexpected HASH, expecting end of file or EOL or STRING",
      ],
    ],
    [
      '  plugin "beancount.plugins.auto_accounts" extra',
      [
        "main.bean:9 Invalid token",
        "main.bean:9 syntax error, unexpected INDENT",
      ],
    ],
  ] as const) {
    deepStrictEqual(
      await plugin(line),
      [...errors, "main.bean:10 Account Expenses"].sort(),
      `\`${line}\` runs no plugin, so Expenses:Food:Tea is never opened (w31-routine/286)`,
    );
  }
  console.log(
    "✓ an include or plugin with anything but a ; comment after its strings loads no file and runs nothing, beside stock's errors on its line (w31-routine/286)",
  );
}
