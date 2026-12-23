/**
 * A budget Fava 1.31 cannot read, on the live engine through the real
 * services (w31-routine/449). Stock `bean-check` reads no `custom` value and
 * the engine's `E11001` is a warning every surface hides, so `"biweekly"`, a
 * number with no currency, a missing amount, a fourth value, or
 * `fiscal_year` on a calendar-year ledger previewed clean on every write and
 * no check named it afterwards, while Fava listed `Failed to parse budget
 * entry: …` at the line and ignored the budget. Each error below is Fava
 * 1.31's for the same text (`FavaLedger.errors`).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { NewLedgerErrorsError } from "@/shared/errors";
import { committingRepo } from "./entry-move";
import { singleFileRepoFactory } from "./single-file-repo";

const HEAD = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Expenses:Fun",
];

/** The issue's in-process repro, one budget Fava refuses per line from 5. */
const REPRO = [
  ...HEAD,
  '2026-01-01 custom "budget" Expenses:Food "biweekly" 100.00 USD',
  '2026-01-01 custom "budget" Expenses:Fun "monthly" 50',
  '2026-01-01 custom "budget" Expenses:Fun "monthly"',
  '2026-01-01 custom "budget" Expenses:Fun "fiscal_year" 600.00 USD',
  '2026-01-01 custom "budget" Expenses:Fun "monthly" 50.00 USD "extra"',
  '2026-01-01 custom "budget" Expenses:Fun 50.00 USD "monthly"',
  // Fava reads these: the interval ignores case, and `month` is an alias.
  '2026-01-01 custom "budget" Expenses:Fun "Monthly" 50.00 USD',
  '2026-01-01 custom "budget" Expenses:Fun "month" 50.00 USD',
  "",
].join("\n");

const FAVA = "Failed to parse budget entry: ";
const INTERVAL = `${FAVA}Invalid interval for budget entry`;

const REPRO_ERRORS = [
  [5, INTERVAL],
  [6, `${FAVA}Expected \`array\`, got \`decimal\` - at \`$[2]\``],
  [7, `${FAVA}Expected \`array\` of length 3, got 2`],
  [8, INTERVAL],
  [9, `${FAVA}Expected \`array\` of length 3, got 4`],
  [10, `${FAVA}Expected \`str\`, got \`array\` - at \`$[1]\``],
].map(([lineno, message]) => [{ filename: "main.bean", lineno }, message]);

/** A ledger whose fiscal year ends 06-30, where Fava reads the fiscal intervals. */
const FISCAL = [
  ...HEAD,
  '2026-01-01 custom "fava-option" "fiscal-year-end" "06-30"',
  '2026-01-01 custom "budget" Expenses:Fun "fiscal_year" 600.00 USD',
  '2026-01-01 custom "budget" Expenses:Fun "fiscal_quarter" 150.00 USD',
  '2026-01-01 custom "budget" Expenses:Fun "FISCAL_YEAR" 600.00 USD',
  '2026-01-01 custom "budget" Expenses:Fun "fortnightly" 50.00 USD',
  "",
].join("\n");

const CLEAN = [
  ...HEAD,
  '2026-01-01 custom "budget" Expenses:Food "monthly" 300.00 USD',
  "",
].join("\n");

/** The errors a check fails on, as backend-v2 reads them: no warning. */
const errorsOf = (
  errors: Array<{ message: string; source?: unknown; severity?: string | null }>,
) =>
  errors
    .filter((error) => error.severity !== "warning")
    .map((error) => [error.source, error.message]);

function data(name: string, source: string) {
  return {
    params: { ledgerId: `synthetic/fava-budget-${name}`, userId: undefined },
    service: new LedgerDataService(
      singleFileRepoFactory(source) as never,
      {} as never,
    ),
  };
}

export async function verifyFavaBudgetErrors(): Promise<void> {
  const fail = (message: string) =>
    `budgets Fava cannot read (w31-routine/449): ${message}`;

  // The raw engine still reads these by its own rule, as warnings: once it
  // raises an error for them, the port reports each one twice.
  const raw = await parseLedgerFiles({ "main.bean": REPRO }, "main.bean");
  deepStrictEqual(
    raw.errors
      .filter((error) => error.code === "E11001")
      .map((error) => error.severity),
    ["warning", "warning", "warning", "warning", "warning"],
    fail("the engine's own budget check stays a warning"),
  );

  const repro = data("repro", REPRO);
  deepStrictEqual(
    errorsOf(await repro.service.getErrors(repro.params)),
    REPRO_ERRORS,
    fail("the errors list Fava 1.31's error at each budget it refuses"),
  );

  // w31-routine/551: `custom"budget"`, escaped `"bud\get"`, and tight spacing
  // around quoted strings are valid Beancount and keep their file:line source.
  const tight = data(
    "tight",
    [
      ...HEAD,
      '2026-01-01 custom"budget" Expenses:Food "bogus" 100.00 USD',
      String.raw`2026-01-01 custom "bud\get" Expenses:Food "bogus" 100.00 USD`,
      '2026-01-01 custom "budget" Expenses:Food"bogus" 100.00 USD',
      '2026-01-01 custom "budget" Expenses:Food "bogus"100.00 USD',
      "",
    ].join("\n"),
  );
  deepStrictEqual(
    errorsOf(await tight.service.getErrors(tight.params)),
    [5, 6, 7, 8].map((lineno) => [{ filename: "main.bean", lineno }, INTERVAL]),
    fail("tightly spaced and escaped custom budget errors keep file:line"),
  );

  // w31-routine/568: date-glued, indented, BOM-prefixed, and syntax-recovered
  // `custom "budget"` and `custom "fava-option"` errors keep their exact
  // file:line through the live engine.
  const gluedAndRecovered = data(
    "glued-recovered",
    [
      ...HEAD,
      '2026-01-01custom "budget" Expenses:Food "bogus-interval" 100 USD',
      '2026-01-01custom "fava-option" "fiscal-year-end" "99-99"',
      "",
      '  2026-01-02 custom "budget" Expenses:Food "bogus-interval" 100 USD',
      // Stock drops an entry with a dated line indented right under it (w6/m14).
      "",
      '  2026-01-02 custom "fava-option" "fiscal-year-end" "99-99"',
      "",
      'junk 2026-01-03 custom "budget" Expenses:Food "bogus-interval" 100 USD',
      "",
      'junk 2026-01-03 custom "fava-option" "fiscal-year-end" "99-99"',
      "",
    ].join("\n"),
  );
  const favaCustomErrors = (await gluedAndRecovered.service.getErrors(
    gluedAndRecovered.params,
  ))
    .filter(
      (error) => error.code === "FAVA_BUDGET" || error.code === "FAVA_OPTION",
    )
    .map((error) => [error.code, error.source, error.message]);
  deepStrictEqual(
    favaCustomErrors,
    [
      ["FAVA_BUDGET", { filename: "main.bean", lineno: 5 }, INTERVAL],
      [
        "FAVA_OPTION",
        { filename: "main.bean", lineno: 6 },
        "Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '99-99'.",
      ],
      ["FAVA_BUDGET", { filename: "main.bean", lineno: 8 }, INTERVAL],
      [
        "FAVA_OPTION",
        { filename: "main.bean", lineno: 10 },
        "Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '99-99'.",
      ],
      ["FAVA_BUDGET", { filename: "main.bean", lineno: 12 }, INTERVAL],
      [
        "FAVA_OPTION",
        { filename: "main.bean", lineno: 14 },
        "Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '99-99'.",
      ],
    ],
    fail(
      "date-glued, indented, and recovered custom budget/fava-option errors keep file:line",
    ),
  );

  // A line stock's parser refuses is no budget: the one below it, written
  // the same up to the tag, is the one Fava names.
  const tagged = data(
    "tagged",
    [
      ...HEAD,
      '2026-01-01 custom "budget" Expenses:Fun "biweekly" 5.00 USD #tag',
      '2026-01-01 custom "budget" Expenses:Fun "biweekly" 5.00 USD',
      "",
    ].join("\n"),
  );
  deepStrictEqual(
    errorsOf(await tagged.service.getErrors(tagged.params)).map(
      ([source, message]) => [(source as { lineno: number }).lineno, message],
    ),
    [
      [5, "parse error: a tag (#tag) is not a valid custom value"],
      [6, INTERVAL],
    ],
    fail("a refused line does not take the budget's place"),
  );

  const fiscal = data("fiscal", FISCAL);
  deepStrictEqual(
    errorsOf(await fiscal.service.getErrors(fiscal.params)),
    [[{ filename: "main.bean", lineno: 9 }, INTERVAL]],
    fail("a 06-30 year reads fiscal_year and fiscal_quarter, not fortnightly"),
  );

  // A write's preview: the clean ledger with the issue's "montly" line
  // appended, as an appendLedgerText dry run checks it.
  const clean = data("clean", CLEAN);
  deepStrictEqual(
    await clean.service.getErrors(clean.params),
    [],
    fail("the control ledger has no error"),
  );
  const projected = await clean.service.checkProjectedErrors({
    ...clean.params,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(
          `${CLEAN}2026-12-01 custom "budget" Expenses:Food "montly" 300.00 USD\n`,
        ).toString("base64"),
      },
    ],
  });
  deepStrictEqual(
    errorsOf(projected),
    [[{ filename: "main.bean", lineno: 6 }, INTERVAL]],
    fail("a projected write previews the budget it adds as an error"),
  );

  // An entry edit that breaks a budget is refused unless allowInvalid, and
  // then the errors list it; an edit beside a broken budget is not refused.
  const files = { "main.bean": CLEAN };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/fava-budget-edit", userId: "usr_1" };
  const budgetRow = async () => {
    const { data: rows } = await journal.getJournal({
      ...params,
      userId: undefined,
      query: { includeSource: true },
    });
    const found = (
      rows as unknown as Array<{
        directive_type: string;
        type?: string;
        entry_hash: string;
        source?: { sha256sum: string } | null;
      }>
    ).find((row) => row.directive_type === "Custom" && row.type === "budget");
    if (!found?.source) throw new Error(fail("no source for the budget"));
    return { entryHash: found.entry_hash, sha256sum: found.source.sha256sum };
  };
  const biweekly =
    '2026-01-01 custom "budget" Expenses:Food "biweekly" 300.00 USD';
  await rejects(
    journal.updateSourceSlice({
      ...params,
      ...(await budgetRow()),
      newContent: biweekly,
    }),
    (error: unknown) =>
      error instanceof NewLedgerErrorsError &&
      error.message.includes(`${INTERVAL} (main.bean:5)`),
    fail("an edit to an interval Fava refuses is refused"),
  );
  deepStrictEqual(commits.length, 0, fail("the refused edit committed"));
  const forced = await journal.updateSourceSlice({
    ...params,
    ...(await budgetRow()),
    newContent: biweekly,
    allowInvalid: true,
  });
  deepStrictEqual(
    [commits.length, errorsOf(forced.validation.newErrors)],
    [1, [[{ filename: "main.bean", lineno: 5 }, INTERVAL]]],
    fail("allowInvalid commits the edit and names the error"),
  );
  const kept = await journal.updateSourceSlice({
    ...params,
    ...(await budgetRow()),
    newContent: biweekly.replace("300.00", "250.00"),
  });
  deepStrictEqual(
    [commits.length, kept.validation.newErrors],
    [2, []],
    fail("a budget the ledger already could not read never blocks an edit"),
  );

  console.log(
    "✓ a budget Fava 1.31 cannot read is one of the ledger's errors at its line, a write that adds one is refused, and a 06-30 year reads fiscal_year (w31-routine/449)",
  );
}
