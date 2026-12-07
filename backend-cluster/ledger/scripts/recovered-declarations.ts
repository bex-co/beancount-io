/**
 * A declaration stock's parser reads past an error on its line, on the live
 * engine through the real services (w31-routine/285). Beancount 3.2.3's parser,
 * recovering from a syntax error, drops each token up to a date and the flag
 * or keyword after it, or a statement's keyword, and reads the directive or
 * statement that starts there: a transaction "commented out" with `//` is
 * booked beside one `syntax error, unexpected SLASH`, `// include "x"` loads
 * its file, `// pushtag #trip` tags the entries below it, and an `include`
 * indented in a transaction drops the transaction and loads the file.
 * rustledger 0.24.0 refused each such line and the lines below it.
 *
 * The errors, entries and balances below are stock `bean-check` and
 * `bean-query`'s on the same text, at stock's lines; the service adds what to
 * write after the colon.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { surfaces, units } from "./bare-total-cost-sale";

/** The note's QA ledger, cut to what its repro reads: `Assets:Cash` is 49.75 USD. */
const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
];
/** The note's live repro from line 9: the coffee after `//`, then the balance. */
const REPRO = [
  ...FUNDED,
  '// 2026-08-30 * "qa-20261203-r7 CAFE" "Coffee"',
  "  Expenses:Food:Coffee  5.00 USD",
  "  Assets:Cash",
  "2026-08-31 balance Assets:Cash 44.75 USD",
  "",
].join("\n");
const SUB = [
  '2026-08-30 * "qa-20261203-r7 sub" "Coffee"',
  "  Expenses:Food:Coffee  5.00 USD",
  "  Assets:Cash",
  "",
].join("\n");

const TEXT_LINE =
  "a line at column 1 starts an entry with its date, or a statement with its keyword; begin a note with ; to make it a comment, and indent a posting or a metadata line under its entry";

/** The errors and `Assets:Cash`'s balance a load of `files` reads. */
async function load(files: Record<string, string>) {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  const cash = snapshot.directives
    .filter((directive): directive is DirectiveJson & { type: "transaction" } =>
      directive.type === "transaction",
    )
    .flatMap((directive) => directive.postings)
    .filter((posting) => posting.account === "Assets:Cash")
    .reduce((sum, posting) => sum + Number(posting.units?.number ?? 0), 0);
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message.split(":")[0]])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    cash: cash.toFixed(2),
    tags: snapshot.directives.flatMap((directive) =>
      directive.type === "transaction" ? [[...(directive.tags ?? [])]] : [],
    ),
  };
}

export async function verifyRecoveredDeclarations(): Promise<void> {
  // The raw engine refuses the line and the postings below it, so the coffee
  // is not booked. Once it books it as stock does, drop the w31-routine/285 reading
  // from `withDeclarationsRecovered` (`parseable-files.ts`).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": REPRO }, "main.bean");
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    rawNarrations,
    ["fund"],
    "the raw engine books a directive after a token stock refuses now; check it gives stock's errors, then drop the w31-routine/285 reading",
  );

  const repro = await surfaces("recovered-directive", REPRO);
  deepStrictEqual(
    { errors: repro.errors, balances: repro.balances },
    {
      errors: [[9, `syntax error, unexpected SLASH: ${TEXT_LINE}`]],
      balances: [["Assets:Cash", units("44.75", "USD")]],
    },
    "the coffee after `//` books, beside stock's one error, and the balance after it passes (w31-routine/285)",
  );

  const withSub = (...lines: string[]) => ({
    "main.bean": [...FUNDED, ...lines, "2026-08-31 balance Assets:Cash 44.75 USD", ""].join("\n"),
    "sub.bean": SUB,
  });
  for (const [line, error] of [
    ['// include "sub.bean"', "syntax error, unexpected SLASH"],
    ['TODO: include "sub.bean"', "syntax error, unexpected CURRENCY"],
    ['x include "sub.bean"', "Invalid token"],
    ['#TODO include "sub.bean"', "syntax error, unexpected TAG"],
    ['option "title" "x" include "sub.bean"', "syntax error, unexpected INCLUDE, expecting end of file or EOL"],
  ] as const) {
    deepStrictEqual(
      await load(withSub(line)),
      {
        errors: [[9, error]],
        cash: "44.75",
        tags: [[], []],
      },
      `\`${line}\` loads its file, as stock does (w31-routine/285)`,
    );
  }
  deepStrictEqual(
    await load(
      withSub(
        '2026-08-29 * "dropped"',
        "  Expenses:Food:Coffee  1.00 USD",
        '  include "sub.bean"',
        "  Assets:Cash",
      ),
    ),
    {
      // Stock's `unexpected INDENT` on line 12 is the engine's own parse
      // error, as on any stray indented line (w31-routine/240).
      errors: [
        [11, "syntax error, unexpected INCLUDE, expecting end of file or EOL or TAG or LINK"],
        [12, "parse error"],
      ],
      cash: "44.75",
      tags: [[], []],
    },
    "an include indented in a transaction drops the transaction and loads its file (w31-routine/285)",
  );
  deepStrictEqual(
    (await load({ "main.bean": REPRO.replace("// 2026-08-30", "2026-08-30") }))
      .cash,
    "44.75",
    "control: the coffee written as usual",
  );

  const tagged = await load({
    "main.bean": [
      ...FUNDED,
      "// pushtag #trip",
      '2026-08-30 * "Coffee"',
      "  Expenses:Food:Coffee  5.00 USD",
      "  Assets:Cash",
      "// poptag #trip",
      "",
    ].join("\n"),
  });
  deepStrictEqual(
    tagged.tags,
    [[], ["trip"]],
    "`// pushtag #trip` tags the entry below it, and `// poptag #trip` pops it (w31-routine/285)",
  );
  deepStrictEqual(
    tagged.errors,
    [
      [9, "syntax error, unexpected SLASH"],
      [13, "syntax error, unexpected SLASH"],
    ],
    "stock's one error on each line (w31-routine/285)",
  );

  const plugin = await load({
    "main.bean": [
      '// plugin "beancount.plugins.auto_accounts"',
      ...FUNDED,
      '2026-08-30 * "Tea"',
      "  Expenses:Food:Tea  5.00 USD",
      "  Assets:Cash",
      "",
    ].join("\n"),
  });
  deepStrictEqual(
    plugin.errors,
    [[1, "syntax error, unexpected SLASH"]],
    "`// plugin` runs the plugin, which opens Expenses:Food:Tea (w31-routine/285)",
  );
  console.log(
    "✓ a transaction, include, pushtag or plugin after a token stock refuses is read as stock reads it, and an include indented in a transaction drops it (w31-routine/285)",
  );
}
