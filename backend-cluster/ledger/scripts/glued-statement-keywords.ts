/**
 * A statement's keyword with a token written against it, on the live engine
 * through the real services (w31-routine/294). Stock 3.2.3's lexer reads `pushtag1`,
 * `pushtags`, `includes`, `options` or `pushmeta-` as the keyword and a token
 * after it, which its grammar (`syntax error, unexpected NUMBER, expecting
 * TAG`) or its lexer (`Invalid token: 's'`) refuses, and Beancount drops the
 * statement: `bean-check`, `bea check` and Fava load no file, run no plugin,
 * set no option, and push or pop nothing. rustledger 0.24.0 read the keyword
 * as the statement and skipped the token, so hosted applied it, with no error
 * at all for a digit, a capital, `-`, `&` or `"`.
 *
 * The errors below are stock's on the same text, at stock's lines; the
 * service adds what to write after the colon, and the engine's words for a
 * pop of nothing pushed stand in for stock's.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import {
  loadRawRustledger,
  loadRustledger,
} from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "",
];
const LATTE = [
  '2026-02-01 * "Cafe" "Latte"',
  "  Expenses:Food  4.50 USD",
  "  Assets:Cash",
];
const BAGEL = [
  '2026-02-02 * "Cafe" "Bagel"',
  "  Expenses:Food  3.00 USD",
  "  Assets:Cash",
];
const POP_ABSENT_TAG = "poptag attempted on tag 'trip' which was never pushed";

/** A metadata value's text, however the engine wraps it; `""` for none. */
const metaText = (value: unknown): string =>
  value === undefined || value === null
    ? ""
    : typeof value === "object" && "value" in value
      ? String((value as { value: unknown }).value)
      : String(value);

/** What a load of `lines` (as `main.bean`, beside `files`) reads: each error's line and message up to its hint, and each transaction's narration, tags and `trip` value. */
async function load(lines: string[], files: Record<string, string> = {}) {
  const snapshot = await parseLedgerFiles(
    { "main.bean": [...lines, ""].join("\n"), ...files },
    "main.bean",
    { today: "2099-01-01" },
  );
  return {
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message.split(": ")[0]])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    entries: snapshot.directives.flatMap((directive) =>
      directive.type === "transaction"
        ? [
            [
              directive.narration,
              [...(directive.tags ?? [])].sort().join(" "),
              metaText(directive.meta?.trip),
            ],
          ]
        : [],
    ),
    title: snapshot.options.title,
  };
}

export async function verifyGluedStatementKeywords(): Promise<void> {
  // Since 0.25 the raw engine refuses `pushtag1` and pushes nothing, as
  // stock does, but in its own words; the scan's error stands in for its
  // (w6/m14). Once it says stock's, check its error stands where stock's
  // does (`stockSyntaxErrors` gives way on a line the engine refuses itself).
  const mod = await loadRustledger();
  const rawFiles = {
    "main.bean": [...OPENS, "pushtag1 #trip", ...LATTE, "poptag #trip", ""]
      .join("\n"),
  };
  const raw = mod.Ledger.fromFiles(rawFiles, "main.bean");
  const rawTags = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.tags ?? []] : [],
    );
  raw.free();
  const rawErrors = (await loadRawRustledger()).parseMultiFile(
    rawFiles,
    "main.bean",
  ).errors;
  deepStrictEqual(
    [
      rawTags,
      rawErrors.length > 0,
      rawErrors.some(
        (error) =>
          error.message.startsWith("syntax error") ||
          error.message.startsWith("Invalid token"),
      ),
    ],
    [[[]], true, false],
    "the raw engine says stock's words for `pushtag1 #trip` now, or tags the latte again; check its error stands where stock's does (w31-routine/294, w6/m14)",
  );

  // The note's repro: line 5 is the pushtag, line 9 the poptag.
  const tagged = (pushtag: string) =>
    load([...OPENS, pushtag, ...LATTE, "poptag #trip"]);
  for (const [line, unexpected] of [
    ["pushtag1 #trip", "syntax error, unexpected NUMBER, expecting TAG"],
    ["pushtagX #trip", "syntax error, unexpected CAPITAL, expecting TAG"],
    ["pushtag- #trip", "syntax error, unexpected MINUS, expecting TAG"],
    ["pushtag& #trip", "syntax error, unexpected FLAG, expecting TAG"],
    ['pushtag"q" #trip', "syntax error, unexpected STRING, expecting TAG"],
    ["pushtags #trip", "Invalid token"],
    ["pushtagx #trip", "Invalid token"],
    ["pushtag. #trip", "Invalid token"],
  ] as const) {
    deepStrictEqual(
      await tagged(line),
      {
        errors: [
          [5, unexpected],
          [9, POP_ABSENT_TAG],
        ],
        entries: [["Latte", "", ""]],
        title: null,
      },
      `\`${line}\` pushes nothing, beside stock's error on its line (w31-routine/294)`,
    );
  }
  deepStrictEqual(
    await tagged("pushtagpushtag #trip"),
    {
      errors: [[5, "syntax error, unexpected PUSHTAG, expecting TAG"]],
      entries: [["Latte", "trip", ""]],
      title: null,
    },
    "a doubled keyword: stock reads the second pushtag, and reports the first (w31-routine/294)",
  );
  for (const line of ["pushtag #trip", "pushtag#trip"]) {
    deepStrictEqual(
      await tagged(line),
      { errors: [], entries: [["Latte", "trip", ""]], title: null },
      `control: \`${line}\` pushes #trip`,
    );
  }
  deepStrictEqual(
    await load([
      ...OPENS,
      "pushtag #trip",
      ...LATTE,
      "poptag1 #trip",
      ...BAGEL,
      "poptag #trip",
    ]),
    {
      errors: [[9, "syntax error, unexpected NUMBER, expecting TAG"]],
      entries: [
        ["Latte", "trip", ""],
        ["Bagel", "trip", ""],
      ],
      title: null,
    },
    "`poptag1 #trip` pops nothing, so the bagel keeps the tag (w31-routine/294)",
  );
  deepStrictEqual(
    await load([
      ...OPENS,
      'pushmeta1 trip: "Paris"',
      ...LATTE,
      "popmeta trip:",
    ]),
    {
      errors: [
        [5, "syntax error, unexpected NUMBER, expecting KEY"],
        [9, "popmeta attempted on key 'trip' which was never pushed"],
      ],
      entries: [["Latte", "", ""]],
      title: null,
    },
    "`pushmeta1 trip:` pushes nothing (w31-routine/294)",
  );
  deepStrictEqual(
    await load([
      ...OPENS,
      'pushmeta trip: "Paris"',
      ...LATTE,
      "popmeta- trip:",
      ...BAGEL,
      "popmeta trip:",
    ]),
    {
      errors: [[9, "syntax error, unexpected MINUS, expecting KEY"]],
      entries: [
        ["Latte", "", "Paris"],
        ["Bagel", "", "Paris"],
      ],
      title: null,
    },
    "`popmeta- trip:` pops nothing, so the bagel keeps the key (w31-routine/294)",
  );

  // `include`: the other file's entry counts only for the spaced statement.
  const other = {
    "other.bean": ['2026-03-01 * "Other"', ...LATTE.slice(1), ""].join("\n"),
  };
  deepStrictEqual(
    (await load([...OPENS, 'include "other.bean"'], other)).entries,
    [["Other", "", ""]],
    "control: the include loads other.bean",
  );
  for (const [line, unexpected] of [
    ['includes "other.bean"', "Invalid token"],
    ['include1 "other.bean"', "syntax error, unexpected NUMBER, expecting STRING"],
  ] as const) {
    deepStrictEqual(
      await load([...OPENS, line], other),
      { errors: [[5, unexpected]], entries: [], title: null },
      `\`${line}\` loads no file (w31-routine/294)`,
    );
  }

  // `plugin`: auto_accounts opens the food account only when it runs.
  const SNACK = ['2026-02-03 * "Snack"', "  Expenses:Snack  1 USD", "  Assets:Cash"];
  deepStrictEqual(
    (await load([...OPENS, 'plugin "beancount.plugins.auto_accounts"', ...SNACK]))
      .errors,
    [],
    "control: auto_accounts opens Expenses:Snack",
  );
  deepStrictEqual(
    (await load([...OPENS, 'plugins "beancount.plugins.auto_accounts"', ...SNACK]))
      .errors,
    [
      [5, "Invalid token"],
      [6, "Account Expenses:Snack was never opened"],
    ],
    "`plugins` runs no plugin (w31-routine/294)",
  );

  // `option`: the title, and a booking method.
  deepStrictEqual(
    (await load(['option "title" "Spaced"', ...OPENS])).title,
    "Spaced",
    "control: the option sets the title",
  );
  deepStrictEqual(
    await load(['option1 "title" "Glued"', ...OPENS]),
    {
      errors: [[1, "syntax error, unexpected NUMBER, expecting STRING"]],
      entries: [],
      title: null,
    },
    "`option1` sets no title (w31-routine/294)",
  );
  const LOTS = [
    "2026-01-01 open Assets:Brokerage",
    "2026-01-01 open Income:Gains",
    '2026-01-05 * "buy a"',
    "  Assets:Brokerage  1 HOOL {10 USD}",
    "  Assets:Cash",
    '2026-01-06 * "buy b"',
    "  Assets:Brokerage  1 HOOL {20 USD}",
    "  Assets:Cash",
    '2026-01-07 * "sell"',
    "  Assets:Brokerage  -1 HOOL {}",
    "  Assets:Cash  25 USD",
    "  Income:Gains",
  ];
  deepStrictEqual(
    (await load(['option "booking_method" "LIFO"', ...OPENS, ...LOTS])).errors,
    [],
    "control: LIFO books the {} sale from the newest lot",
  );
  deepStrictEqual(
    (await load(['options "booking_method" "LIFO"', ...OPENS, ...LOTS])).errors
      .map(([line, message]) => [line, String(message).split(" for ")[0]]),
    [
      [1, "Invalid token"],
      [14, "Ambiguous lot match"],
    ],
    "`options` keeps STRICT booking, which refuses the {} sale (w31-routine/294)",
  );

  // Every write preview and gate diffs this error list: the note's live
  // preview 1 previews stock's two errors, and is refused without
  // allowInvalid.
  const FUNDED = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Expenses:Food:Groceries",
    "2026-01-01 open Equity:Opening",
    "",
    '2026-01-02 * "fund"',
    "  Assets:Cash  49.75 USD",
    "  Equity:Opening",
    "",
  ].join("\n");
  const preview = [
    FUNDED,
    "pushtag1 #qa-20261203-r11",
    '2026-08-31 * "qa-20261203-r11 grocery"',
    "  Expenses:Food:Groceries  1.00 USD",
    "  Assets:Cash",
    "poptag #qa-20261203-r11",
    "",
  ].join("\n");
  const { factory } = committingRepo({ "main.bean": FUNDED });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/glued-statement-keywords",
    userId: undefined,
  };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        { path: "main.bean", content: Buffer.from(preview).toString("base64") },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors
        .map((error) => [error.source?.lineno, error.message.split(": ")[0]])
        .sort((a, b) => Number(a[0]) - Number(b[0])),
    ],
    [
      0,
      [
        [9, "syntax error, unexpected NUMBER, expecting TAG"],
        [13, "poptag attempted on tag 'qa-20261203-r11' which was never pushed"],
      ],
    ],
    "the dry run previews stock's syntax error and its pop error (w31-routine/294)",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "update");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.includes("would introduce 2 new bean-check errors"),
    true,
    `the write is refused without allowInvalid (got ${refusal})`,
  );
  console.log(
    "✓ a statement with a token written against its keyword loads, runs, sets, pushes and pops nothing, beside stock's error on its line (w31-routine/294)",
  );
}
