/**
 * A posting flag written against its account on the live engine through the
 * real services (w31-routine/256). Beancount's lexer reads `!`, `*`, `&`, `?` and `%`
 * as tokens of their own, so `  !Assets:Cash  -5.00 USD` is a `!` posting, as
 * `  ! Assets:Cash` is, and `bean-check` 3.2.3 reads it clean. rustledger
 * 0.24.0 needs the space: it refused the line `parse error: unexpected input`
 * and dropped the posting, so the transaction read unbalanced and the
 * `balance` after it failed. The parse hands the engine the flag spaced
 * (`withFlagsSpacedFromAccounts`).
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const BEFORE = [
  "2026-11-01 open Assets:Cash",
  "2026-11-01 open Expenses:Food:Coffee",
  "2026-11-01 open Equity:Opening",
  "",
  '2026-11-01 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");

/** The note's repro, the cash posting's line written as `posting`. */
const appended = (posting: string) =>
  [
    '2026-11-30 * "qa" "flag against account"',
    "  Expenses:Food:Coffee  5.00 USD",
    posting,
    "",
    "2026-12-01 balance Assets:Cash  44.75 USD",
    "",
  ].join("\n");

const read = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction" && directive.date === "2026-11-30"
      ? directive.postings.map(
          (posting) =>
            `${posting.flag ?? "-"} ${posting.account} ${posting.units?.number}`,
        )
      : [],
  );

const errorsOf = async (text: string) =>
  (await parseLedgerFiles({ "main.bean": text }, "main.bean")).errors.map(
    (error) => [error.line, error.column, error.message],
  );

export async function verifyFlagsAgainstAccounts(): Promise<void> {
  // The raw engine still drops the posting. Once it reads `!Assets:Cash` as a
  // `!` posting, drop withFlagsSpacedFromAccounts.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": `${BEFORE}${appended("  !Assets:Cash  -5.00 USD")}` },
    "main.bean",
  );
  const rawRead = [
    raw.getErrors().some((error) => error.message.startsWith("parse errors")),
    read(raw.getDirectives()),
  ];
  raw.free();
  deepStrictEqual(
    rawRead,
    [true, ["- Expenses:Food:Coffee 5.00"]],
    "the raw engine reads a flag written against its account now; drop withFlagsSpacedFromAccounts (w31-routine/256)",
  );

  // Each flag stock reads, at a two-space and a tab indent, reads clean with
  // the posting and its flag, as in bean-check.
  for (const flag of ["!", "*", "&", "?", "%"]) {
    for (const indent of ["  ", "\t"]) {
      const posting = `${indent}${flag}Assets:Cash  -5.00 USD`;
      const snapshot = await parseLedgerFiles(
        { "main.bean": `${BEFORE}${appended(posting)}` },
        "main.bean",
      );
      deepStrictEqual(
        [snapshot.errors, read(snapshot.directives)],
        [[], ["- Expenses:Food:Coffee 5.00", `${flag} Assets:Cash -5.00`]],
        `${JSON.stringify(posting)} reads clean with its ${flag} posting, as in bean-check (w31-routine/256)`,
      );
    }
  }

  // `#Assets` is stock's tag: the line stays refused, its transaction leaves
  // the balance, and the assertion fails, as in bean-check.
  const tagged = await errorsOf(
    `${BEFORE}${appended("  #Assets:Cash  -5.00 USD")}`,
  );
  deepStrictEqual(
    tagged.map(([line]) => line).sort(),
    [10, 12],
    `#Assets:Cash stays refused at its line, and the balance fails (got ${JSON.stringify(tagged)})`,
  );

  // An error on the line keeps its column, as written: the space comes from
  // the indent. Stock refuses the `2` at line 10 too, and the balance fails.
  const extra = "  !Assets:Cash  -5.00 USD {1 USD 2}";
  deepStrictEqual(
    (await errorsOf(`${BEFORE}${appended(extra)}`)).map(([line, column]) => [
      line,
      column,
    ]),
    [
      [10, extra.indexOf("2}") + 1],
      [12, 1],
    ],
    "an error after the flag keeps its line and column as written (w31-routine/256)",
  );

  const text = `${BEFORE}${appended("  !Assets:Cash  -5.00 USD")}`;
  const repo = fileMapRepoFactory({ "main.bean": text }) as never;
  const params = { ledgerId: "synthetic/flags-against-accounts", userId: undefined };
  const rows = async (query: string) =>
    (
      await new LedgerShellService(repo, {} as never).queryShell({
        ...params,
        query,
      })
    ).table?.rows;
  deepStrictEqual(
    await rows(
      "SELECT date, flag, posting_flag, position WHERE account = 'Assets:Cash' ORDER BY date",
    ),
    [
      ["2026-11-01", "*", null, "49.75 USD"],
      ["2026-11-30", "*", "!", "-5.00 USD"],
    ],
    "BQL reads the ! posting, as bean-query does (w31-routine/256)",
  );

  // The journal lists the posting with its flag; its Entry Context opens the
  // text as written.
  const journal = new LedgerJournalService(repo, {} as never);
  const row = (await journal.getJournal(params)).data.find(
    (item) => (item as { date?: string }).date === "2026-11-30",
  ) as unknown as
    | { entry_hash: string; postings: { flag?: string | null; account: string }[] }
    | undefined;
  deepStrictEqual(
    row?.postings.map((posting) => `${posting.flag ?? "-"} ${posting.account}`),
    ["- Expenses:Food:Coffee", "! Assets:Cash"],
    "the journal lists the ! posting (w31-routine/256)",
  );
  const context =
    row === undefined
      ? undefined
      : await journal.getContext({ ...params, entryHash: row.entry_hash });
  deepStrictEqual(
    context?.slice.split("\n"),
    [
      '2026-11-30 * "qa" "flag against account"',
      "  Expenses:Food:Coffee  5.00 USD",
      "  !Assets:Cash  -5.00 USD",
    ],
    "the Entry Context opens the text as written (w31-routine/256)",
  );

  // The append's dry run previews no new error, as bean-check reads it.
  const { factory } = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(factory as never, {} as never);
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(text).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [projected.errorsBefore, projected.newErrors],
    [0, []],
    "appending the repro previews no new error, as bean-check reads it (w31-routine/256)",
  );
  console.log(
    "✓ a posting flag written against its account reads as stock reads it, in checks, BQL, the journal and write previews (w31-routine/256)",
  );
}
