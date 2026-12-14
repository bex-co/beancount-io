/**
 * Dates written with an extra zero (`2026-11-030`, `2026-011-30`,
 * `02026-11-30`) on the live engine through the real services (w31-routine/258).
 * Beancount's lexer reads a date's year from four digits or more and its month
 * and day from any number, each with `int()`, so `bean-check` 3.2.3 reads
 * each as 2026-11-30 and checks the ledger clean. rustledger 0.24.0 refused
 * the directive with `parse error: unexpected input`, so the transaction left
 * every balance and an `open` left its account never opened. The parse hands
 * the engine each such date at its width (`withStockDates`).
 *
 * The answers below are stock `bean-check`'s on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { sliceSha256 } from "@/foundation/rustledger";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const BEFORE = [
  "2026-11-01 open Assets:Cash",
  "2026-11-01 open Assets:Stock QAX",
  "2026-11-01 open Expenses:Food:Coffee",
  "2026-11-01 open Equity:Opening",
  "",
  '2026-11-01 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");

/** The note's repro: a 5.00 USD coffee dated `date`, then the balance after it. */
const entry = (date: string) =>
  [
    `${date} * "qa" "extra zero"`,
    "  Expenses:Food:Coffee  5.00 USD",
    "  Assets:Cash",
  ].join("\n");
const appended = (date: string) =>
  `${entry(date)}\n\n2026-12-01 balance Assets:Cash  44.75 USD\n`;

/** Each directive dated 2026-11-30 or later, as `type date`, a transaction's postings after it. */
const read = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.date < "2026-11-30"
      ? []
      : [
          [
            `${directive.type} ${directive.date}`,
            ...(directive.type === "transaction"
              ? directive.postings.map(
                  (posting) =>
                    `${posting.account} ${posting.units?.number ?? ""}${posting.cost?.date ? ` {${posting.cost.date}}` : ""}`,
                )
              : []),
          ].join(" | "),
        ],
  );

const parse = (text: string) =>
  parseLedgerFiles({ "main.bean": text }, "main.bean");

export async function verifyStockDates(): Promise<void> {
  // The raw engine still refuses the date. Once it reads `2026-11-030` as
  // stock does, drop withStockDates.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": `${BEFORE}${appended("2026-11-030")}` },
    "main.bean",
  );
  const rawRead = [
    raw.getErrors().some((error) => error.message.startsWith("parse errors")),
    read(raw.getDirectives()),
  ];
  raw.free();
  deepStrictEqual(
    rawRead,
    [true, ["balance 2026-12-01"]],
    "the raw engine reads 2026-11-030 now; drop withStockDates (w31-routine/258)",
  );

  // Every spelling the note names, and the controls, read clean, with the
  // coffee dated 2026-11-30 and counted in the balance, as in bean-check.
  for (const date of [
    "2026-11-030",
    "2026-011-30",
    "02026-11-30",
    "002026-11-30",
    "2026/11/030",
    "2026-11-30",
    "2026/11/30",
    "2026-11/30",
  ]) {
    const snapshot = await parse(`${BEFORE}${appended(date)}`);
    deepStrictEqual(
      [snapshot.errors, read(snapshot.directives)],
      [
        [],
        [
          "transaction 2026-11-30 | Expenses:Food:Coffee 5.00 | Assets:Cash -5.00",
          "balance 2026-12-01",
        ],
      ],
      `a transaction dated ${date} reads clean as 2026-11-30, as in bean-check (w31-routine/258)`,
    );
  }

  // An `open`, a `price`, a `balance`, a cost date and a metadata date, each
  // written with an extra zero, read as stock reads them.
  const others = await parse(
    [
      "2026-11-001 open Assets:Cash",
      "2026-11-01 open Assets:Stock QAX",
      "2026-11-01 open Equity:Opening",
      "  due: 2026-11-005",
      "",
      '2026-11-030 * "buy"',
      "  Assets:Stock  1 QAX {6 USD, 2026-11-005}",
      "  Equity:Opening",
      "",
      "2026-11-030 price QAX  7 USD",
      "2026-12-001 balance Assets:Stock  1 QAX",
      "",
    ].join("\n"),
  );
  deepStrictEqual(
    [
      others.errors,
      read(others.directives),
      others.directives.find(
        (directive) =>
          directive.type === "open" && directive.account === "Equity:Opening",
      )?.meta?.due,
    ],
    [
      [],
      [
        "transaction 2026-11-30 | Assets:Stock 1 {2026-11-05} | Equity:Opening -6",
        "price 2026-11-30",
        "balance 2026-12-01",
      ],
      "2026-11-05",
    ],
    "an open, price, balance, cost date and metadata date with an extra zero read as bean-check reads them (w31-routine/258)",
  );

  // A year past 9999 is still refused: the coffee leaves the balance.
  const refused = await parse(`${BEFORE}${appended("20260-11-30")}`);
  deepStrictEqual(
    [
      refused.errors.some((error) => error.line === 9),
      refused.errors.some((error) =>
        error.message.startsWith("Balance failed for Assets:Cash"),
      ),
      read(refused.directives),
    ],
    [true, true, ["balance 2026-12-01"]],
    "a year past 9999 is still refused, as in bean-check (w31-routine/258)",
  );

  // The entry has a source and a context by the journal's hash, resent as
  // served it writes nothing, an edit that keeps the spelling names the
  // rewrite, and one that writes YYYY-MM-DD edits it by its hash.
  const text = entry("2026-11-030");
  const files: Record<string, string> = {
    "main.bean": `${BEFORE}${appended("2026-11-030")}`,
  };
  const { factory, commits } = committingRepo(files);
  const journal = new LedgerJournalService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/stock-dates", userId: "usr_1" };
  const row = async () =>
    (
      (
        await journal.getJournal({
          ...params,
          userId: undefined,
          query: { includeSource: true, limit: 100 },
        })
      ).data as unknown as Array<{
        entry_hash: string;
        date: string;
        narration?: string;
        source?: { lineno: number; sha256sum: string } | null;
      }>
    ).find((item) => item.narration === "extra zero");
  const served = await row();
  deepStrictEqual(
    [served?.date, served?.source?.lineno, served?.source?.sha256sum],
    ["2026-11-30", 9, sliceSha256(text)],
    "the journal lists the entry dated 2026-11-30 with its source (w31-routine/258)",
  );
  const { entry_hash: entryHash, source } = served!;
  const context = await journal.getContext({
    ...params,
    userId: undefined,
    entryHash,
  });
  deepStrictEqual(
    context.slice,
    text,
    "the Entry Context opens the text as written (w31-routine/258)",
  );
  const same = await journal.updateSourceSlice({
    ...params,
    entryHash,
    sha256sum: source!.sha256sum,
    newContent: text,
  });
  const kept = await journal
    .updateSourceSlice({
      ...params,
      entryHash,
      sha256sum: source!.sha256sum,
      newContent: `${text}\n  memo: "edited"`,
    })
    .then(
      () => "written",
      (error: unknown) => String(error),
    );
  deepStrictEqual(
    [same.unchanged, kept, commits.length],
    [
      true,
      "BadUserInputError: newContent dates its entry 2026-11-030; an entry edit takes YYYY-MM-DD: write 2026-11-030 as 2026-11-30",
      0,
    ],
    "resent as served writes nothing, and an edit keeping the spelling names the rewrite (w31-routine/258)",
  );
  const dashed = `${entry("2026-11-30")}\n  memo: "edited"`;
  await journal.updateSourceSlice({
    ...params,
    entryHash,
    sha256sum: source!.sha256sum,
    newContent: dashed,
  });
  deepStrictEqual(
    [commits.length, files["main.bean"]!.includes(dashed), (await row())?.source?.sha256sum],
    [1, true, sliceSha256(dashed)],
    "an edit that writes YYYY-MM-DD edits the entry by its hash (w31-routine/258)",
  );

  // A whole-file write's dry run previews no new error, as bean-check reads it.
  const before = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(before.factory as never, {} as never);
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      userId: undefined,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(
            `${BEFORE}${appended("2026-11-030")}`,
          ).toString("base64"),
        },
      ],
    }),
    () => service.getErrors({ ...params, userId: undefined }),
  );
  deepStrictEqual(
    [projected.errorsBefore, projected.newErrors],
    [0, []],
    "a write holding 2026-11-030 previews no new error, as bean-check reads it (w31-routine/258)",
  );

  // w31-routine/609: colon-glued extended metadata dates (`  due:02026-01-05`,
  // posting `    due:02026-01-05`, `pushmeta due:02026-01-05`,
  // `  due:2026/01/005`, `  due:2026/01/05`) parse as 2026-01-05 (not 2020/5/2026)
  // in both directives and BQL, while account colons, strings and comments stay untouched.
  const colonGluedSource = [
    "2026-01-01 open Assets:Cash USD",
    "2026-01-01 open Assets:2026-01-005 USD",
    "2026-01-01 open Expenses:Food USD",
    "",
    '2026-01-02 * "QA-Employer" "txn extended"',
    "  due:02026-01-05",
    "  slash:2026/01/05",
    "  slash_ext:2026/01/005",
    "  acct:Assets:2026-01-005",
    '  quoted: "due:02026-01-05"',
    "  ; due:02026-01-05",
    "  Assets:Cash  -5 USD",
    "    due:02026-01-05",
    "  Expenses:Food  5 USD",
    "",
    "pushmeta due:02026-01-05",
    '2026-01-03 * "QA-Pushed" "pushed extended"',
    "  Assets:Cash  -2 USD",
    "  Expenses:Food  2 USD",
    "popmeta due:",
    "",
  ].join("\n");
  const colonGlued = await parse(colonGluedSource);
  const colonTxns = colonGlued.directives.filter(
    (directive) => directive.type === "transaction",
  );
  const colonBql = await queryLedgerFilesResult(
    { "main.bean": colonGluedSource },
    "main.bean",
    "SELECT date, entry_meta('due') WHERE payee = 'QA-Employer' OR payee = 'QA-Pushed'",
  );
  deepStrictEqual(
    [
      colonGlued.errors,
      colonTxns.map((txn) => [txn.meta, txn.postings[0]?.meta]),
      colonBql.errors,
      colonBql.rows,
    ],
    [
      [],
      [
        [
          {
            due: "2026-01-05",
            slash: "2026-01-05",
            slash_ext: "2026-01-05",
            acct: "Assets:2026-01-005",
            quoted: "due:02026-01-05",
          },
          { due: "2026-01-05" },
        ],
        [{ due: "2026-01-05" }, undefined],
      ],
      [],
      [
        ["2026-01-02", "2026-01-05"],
        ["2026-01-02", "2026-01-05"],
        ["2026-01-03", "2026-01-05"],
        ["2026-01-03", "2026-01-05"],
      ],
    ],
    "colon-glued extended metadata dates parse as dates (not integer arithmetic) across directives and BQL while leaving account colons and strings untouched (w31-routine/609)",
  );
  console.log(
    "✓ a date written with an extra zero reads as stock reads it, in checks, the journal, edits by hash and write previews (w31-routine/258, w31-routine/609)",
  );
}
