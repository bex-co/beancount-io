/**
 * A `fiscal-year-end` Fava option hosted cannot read, on the live engine
 * through the real services (w31-routine/326). Hosted dropped it without a word:
 * the errors stayed empty, `time=FY2026` reported calendar 2026 and
 * `interval=fiscal_year` said to set the option the ledger sets. The errors
 * are Fava 1.31's (`FavaLedger.errors`) for the same text, the refusals
 * `bea`'s, and the control's figures Fava's for `"06-30"`.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, rejects } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerFinanceService } from "@/features/ledger/service/ledger-finance-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { BadUserInputError } from "@/shared/errors";
import { singleFileRepoFactory } from "./single-file-repo";

/** The issue's synthetic repro, `option` its option line. */
const repro = (option: string) =>
  [
    'option "operating_currency" "USD"',
    option,
    "2024-01-01 open Assets:Checking USD",
    "2024-01-01 open Expenses:Food USD",
    "",
    '2025-12-31 * "in FY2026"',
    "  Expenses:Food  31.00 USD",
    "  Assets:Checking",
    "",
    '2026-10-01 * "in FY2027"',
    "  Expenses:Food  10.00 USD",
    "  Assets:Checking",
    "",
  ].join("\n");
const INVALID = '2020-01-01 custom "fava-option" "fiscal-year-end" "06-31"';
const CONTROL = '2020-01-01 custom "fava-option" "fiscal-year-end" "06-30"';

function services(name: string, source: string) {
  const factory = singleFileRepoFactory(source) as never;
  return {
    params: { ledgerId: `synthetic/fiscal-year-end-${name}`, userId: undefined },
    data: new LedgerDataService(factory, {} as never),
    finance: new LedgerFinanceService(factory, {} as never),
    journal: new LedgerJournalService(factory, {} as never),
  };
}

const errorsOf = (errors: Array<{ message: string; source?: unknown }>) =>
  errors.map((error) => [error.source, error.message]);

export async function verifyFiscalYearEndUnreadable(): Promise<void> {
  const fail = (message: string) =>
    `unreadable fiscal-year-end (w31-routine/326): ${message}`;

  const broken = services("invalid", repro(INVALID));
  deepStrictEqual(
    errorsOf(await broken.data.getErrors(broken.params)),
    [
      [
        { filename: "main.bean", lineno: 2 },
        "Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '06-31'.",
      ],
    ],
    fail("the errors list Fava 1.31's error at line 2"),
  );
  const refused = (error: unknown) =>
    error instanceof BadUserInputError &&
    /^The ledger's fiscal-year-end option is invalid, .* main\.bean:2: .*'06-31'\. Declare the year end as MM-DD/.test(
      error.message,
    );
  await rejects(
    broken.finance.getIncomeStatement({ ...broken.params, time: "FY2026" }),
    refused,
    fail("the income statement refuses time=FY2026"),
  );
  await rejects(
    broken.journal.getJournal({ ...broken.params, query: { time: "FY2026" } }),
    refused,
    fail("the journal refuses time=FY2026"),
  );
  await rejects(
    broken.data.getIntervalTotals({
      ...broken.params,
      accountName: "Expenses",
      interval: "fiscal_year",
    }),
    refused,
    fail("interval=fiscal_year is refused, naming the option"),
  );
  const calendar = await broken.finance.getIncomeStatement({
    ...broken.params,
    time: "2026",
    interval: "year",
  });
  deepStrictEqual(
    calendar.expenses_data.map(({ date, balance }) => [date, balance]),
    [["2026-12-31", { USD: "10.00" }]],
    fail("time=2026 still answers the calendar year"),
  );

  const control = services("control", repro(CONTROL));
  deepStrictEqual(
    await control.data.getErrors(control.params),
    [],
    fail("the 06-30 control has no error"),
  );
  const fiscal = await control.finance.getIncomeStatement({
    ...control.params,
    time: "FY2026",
    interval: "fiscal_year",
  });
  deepStrictEqual(
    fiscal.expenses_data.map(({ date, balance }) => [date, balance]),
    [["2026-06-30", { USD: "31.00" }]],
    fail("the control's FY2026 is Fava's July-June year"),
  );

  // A write's preview: the control ledger with the issue's line and a
  // misspelled one appended, as an appendLedgerText dry run checks them.
  const projected = await control.data.checkProjectedErrors({
    ...control.params,
    overlays: [
      {
        path: "main.bean",
        content: Buffer.from(
          repro(CONTROL) +
            [
              '2026-12-01 custom "fava-option" "fiscal-year-end" "06-31"',
              '2026-12-01 custom "fava-option" "fiscal-year-ends" "06-30"',
              "",
            ].join("\n"),
        ).toString("base64"),
      },
    ],
  });
  deepStrictEqual(
    errorsOf(projected),
    [
      [
        { filename: "main.bean", lineno: 13 },
        "Failed to parse fava-option entry: Invalid 'fiscal_year_end' option: '06-31'.",
      ],
      [
        { filename: "main.bean", lineno: 14 },
        "Failed to parse fava-option entry: Unknown option `fiscal_year_ends`",
      ],
    ],
    fail("a projected write previews each unreadable option line as an error"),
  );
  const misspelled = services(
    "misspelled",
    repro('2020-01-01 custom "fava-option" "fiscal-year-ends" "06-30"'),
  );
  await rejects(
    misspelled.finance.getIncomeStatement({
      ...misspelled.params,
      time: "FY2026",
    }),
    (error: unknown) =>
      error instanceof BadUserInputError &&
      /looks misspelled, .* Unknown option `fiscal_year_ends`\. It looks like fiscal-year-end\./.test(
        error.message,
      ),
    fail("a misspelled name with no declaration is refused"),
  );
  console.log(
    "✓ an unreadable fiscal-year-end is one of the ledger's errors at its line, and a fiscal time or interval is refused naming it (w31-routine/326)",
  );
}
