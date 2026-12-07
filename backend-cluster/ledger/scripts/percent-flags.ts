/**
 * A `%` flag on the live engine through the real services (w31-routine/192).
 * Beancount's lexer reads `%` as a flag, on a transaction and on a posting,
 * as it reads `!`, `&`, `#` and `?`. rustledger 0.24.0 reads it as a comment:
 * an indented `% Assets:Cash -10.00 USD` posting was dropped without a word,
 * so a balance assertion it breaks read clean, and a `2026-08-26 % "payee"`
 * transaction was refused `parse error: unexpected input`. The parse hands the
 * engine a flag no line of the ledger uses in place of each `%` and reads `%`
 * back (`percentFlagStandIn`).
 *
 * The answers below are stock `bean-check` and `bean-query`'s on the same
 * text. The ledger also writes `&` and `?` as real flags, so the stand-in is a
 * capital, and they read back as written.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerJournalService } from "@/features/ledger/service/ledger-journal-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  "2026-08-20 open Assets:Cash",
  "2026-08-20 open Expenses:Food:Coffee",
  "2026-08-20 open Equity:Opening-Balances",
  "",
  '2026-08-20 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening-Balances",
  "",
];

const POSTING_FLAGS = [
  '2026-08-25 * "qa" "percent posting flags"',
  "  % Assets:Cash             -10.00 USD",
  "  % Expenses:Food:Coffee     10.00 USD",
  "",
];

const LEDGER = [
  ...OPENS,
  ...POSTING_FLAGS,
  '2026-08-26 % "qa" "percent transaction flag"',
  "  Assets:Cash  -1.00 USD",
  "  Expenses:Food:Coffee",
  "",
  '2026-08-27 & "qa" "real flags"',
  "  ? Assets:Cash  -1.00 USD",
  "  Expenses:Food:Coffee  1.00 USD",
  "",
  "2026-08-29 balance Assets:Cash 37.75 USD",
  "",
].join("\n");

const read = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction"
      ? [
          [
            directive.date,
            directive.flag,
            ...directive.postings.map(
              (posting) =>
                `${posting.flag ?? "-"} ${posting.account} ${posting.units?.number}`,
            ),
          ],
        ]
      : [],
  );

export async function verifyPercentFlags(): Promise<void> {
  // The raw engine still reads `%` as a comment. Once it reads a `%` posting
  // and transaction as flags, drop percentFlagStandIn and its read-back.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": [...OPENS, ...POSTING_FLAGS].join("\n") },
    "main.bean",
  );
  const rawRead = [raw.getErrors().length, read(raw.getDirectives())];
  raw.free();
  deepStrictEqual(
    rawRead,
    [
      0,
      [
        ["2026-08-20", "*", "- Assets:Cash 49.75", "- Equity:Opening-Balances -49.75"],
        ["2026-08-25", "*"],
      ],
    ],
    "the raw engine reads a % posting now; check a % transaction too, then drop the stand-in (w31-routine/192)",
  );

  const files = { "main.bean": LEDGER };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(
    [snapshot.errors, read(snapshot.directives)],
    [
      [],
      [
        ["2026-08-20", "*", "- Assets:Cash 49.75", "- Equity:Opening-Balances -49.75"],
        ["2026-08-25", "*", "% Assets:Cash -10.00", "% Expenses:Food:Coffee 10.00"],
        ["2026-08-26", "%", "- Assets:Cash -1.00", "- Expenses:Food:Coffee 1.00"],
        ["2026-08-27", "&", "? Assets:Cash -1.00", "- Expenses:Food:Coffee 1.00"],
      ],
    ],
    "a % posting and transaction read with every posting, and & and ? as written, as stock reads them (w31-routine/192)",
  );

  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: "synthetic/percent-flags", userId: undefined };
  const rows = async (query: string) =>
    (
      await new LedgerShellService(repo, {} as never).queryShell({
        ...params,
        query,
      })
    ).table?.rows;
  deepStrictEqual(
    {
      cash: await rows(
        "SELECT date, flag, posting_flag, position WHERE account = 'Assets:Cash' ORDER BY date",
      ),
      sums: await rows(
        "SELECT account, sum(position) GROUP BY account ORDER BY account",
      ),
    },
    {
      cash: [
        ["2026-08-20", "*", null, "49.75 USD"],
        ["2026-08-25", "*", "%", "-10.00 USD"],
        ["2026-08-26", "%", null, "-1.00 USD"],
        ["2026-08-27", "&", "?", "-1.00 USD"],
      ],
      sums: [
        ["Assets:Cash", { USD: "37.75" }],
        ["Equity:Opening-Balances", { USD: "-49.75" }],
        ["Expenses:Food:Coffee", { USD: "12.00" }],
      ],
    },
    "BQL reads the % postings and flags, as bean-query does (w31-routine/192)",
  );

  // The % transaction's detail opens on its own text.
  const journal = new LedgerJournalService(repo, {} as never);
  const row = (await journal.getJournal(params)).data.find(
    (item) => (item as { flag?: string }).flag === "%",
  ) as unknown as { entry_hash: string } | undefined;
  const context =
    row === undefined
      ? undefined
      : await journal.getContext({ ...params, entryHash: row.entry_hash });
  deepStrictEqual(
    context?.slice.split("\n")[0],
    '2026-08-26 % "qa" "percent transaction flag"',
    "the % transaction's Entry Context opens its own text (w31-routine/192)",
  );

  // Every write preview and gate diffs this error list: a % posting that
  // breaks an assertion is a new error, and the write is refused.
  const before = [
    ...OPENS,
    "2026-08-29 balance Assets:Cash 49.75 USD",
    "",
  ].join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(
            `${before}\n${POSTING_FLAGS.join("\n")}`,
          ).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  const failed = "Balance failed for Assets:Cash";
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => error.message.slice(0, failed.length)),
    ],
    [0, [failed]],
    "a % posting dated before the assertion previews one new Balance failed error, as bean-check fails it (w31-routine/192)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(failed),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );

  // An indented % line that is no posting is stock's syntax error; the
  // engine read it as a comment. Stock drops its transaction, so the balance
  // after it fails, as bean-check 3.2.3 says (w31-routine/255).
  const stray = await parseLedgerFiles(
    {
      "main.bean": LEDGER.replace(
        "  ? Assets:Cash  -1.00 USD",
        "  ? Assets:Cash  -1.00 USD\n  % not a posting",
      ),
    },
    "main.bean",
  );
  deepStrictEqual(
    stray.errors
      .map((error) => [error.line, error.message])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    [
      [19, "Invalid token: 'not'"],
      [19, "Invalid token: 'a'"],
      [19, "Invalid token: 'posting'"],
      [22, "Balance failed for Assets:Cash: expected 37.75 USD, got 38.75 USD"],
    ],
    "an indented % line that is no posting is stock's invalid tokens at its line, and its transaction leaves the balance, as in bean-check (w31-routine/192, w31-routine/255)",
  );

  // A bare % header, at the end of its line or its file: the capital stand-in
  // joins nothing there, so the engine reads it as a flag, as stock does
  // (w31-routine/303).
  const bare = await parseLedgerFiles(
    {
      "main.bean": `${LEDGER}2026-08-30 %\n  Assets:Cash  -2.00 USD\n  Expenses:Food:Coffee\n\n2026-08-31 balance Assets:Cash 35.75 USD\n2026-09-01 %`,
    },
    "main.bean",
  );
  deepStrictEqual(
    [bare.errors, read(bare.directives).slice(-2)],
    [
      [],
      [
        ["2026-08-30", "%", "- Assets:Cash -2.00", "- Expenses:Food:Coffee 2.00"],
        ["2026-09-01", "%"],
      ],
    ],
    "a bare % header in a ledger that writes & and ? reads clean with its postings, as bean-check 3.2.3 reads it (w31-routine/303)",
  );
  console.log(
    "✓ a % flag on a posting or a transaction reads as stock reads it, in checks, BQL, the journal and write previews (w31-routine/192)",
  );
}
