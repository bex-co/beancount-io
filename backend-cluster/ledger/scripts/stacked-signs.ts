/**
 * Stacked signs on the live engine through the real services (w31-routine/227).
 * Beancount's grammar reads a sign as a unary operator over any number
 * expression, so `--5.00` is 5.00 and `-+5` is -5. rustledger 0.24.0 refuses a
 * second sign at the start of an amount or after an operator, and a sign set
 * apart from its number after an operator, then keeps the posting with only
 * the sign nearest its number: an importer's `--5.00` refund booked as a
 * -5.00 charge and left the transaction unbalanced by 10.00. The parse hands
 * the engine one sign per run (`withCollapsedSigns`).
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

const OPENS = [
  'option "operating_currency" "USD"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Euro",
  "2026-01-01 open Expenses:Food",
  "",
];

const REFUND = [
  '2026-02-01 * "Shop" "refund written by an importer"',
  "  Expenses:Food  --5.00 USD",
  "  Assets:Cash    -5.00 USD",
  "",
];

/** Each form the note lists, the cash leg elided, then what stock books. */
const FORMS: Array<[string, string]> = [
  ["--5.00 USD", "5.00"],
  ["- -5.00 USD", "5.00"],
  ["-+5 USD", "-5"],
  ["+-5 USD", "-5"],
  ["---5 USD", "-5"],
  ["5 - --2 USD", "3"],
  ["5 * - 2 USD", "-10"],
];

const formLines = FORMS.flatMap(([amount], at) => [
  `2026-03-${String(at + 1).padStart(2, "0")} * "form ${at + 1}"`,
  `  Expenses:Food  ${amount}`,
  "  Assets:Cash",
  "",
]);

const PRICED = [
  '2026-04-01 * "priced"',
  "  Assets:Euro  10 EUR @ --1.10 USD",
  "  Assets:Cash",
  "",
];

const LEDGER = [...OPENS, ...REFUND, ...formLines, ...PRICED].join("\n");

const read = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) =>
    directive.type === "transaction"
      ? [
          directive.postings
            .filter((posting) => posting.account !== "Assets:Cash")
            .map(
              (posting) =>
                `${posting.account} ${posting.units?.number}${posting.price ? ` @ ${posting.price.number}` : ""}`,
            )
            .join(", "),
        ]
      : [],
  );

export async function verifyStackedSigns(): Promise<void> {
  // The raw engine still refuses the second sign and keeps the nearer one.
  // Once it reads `--5.00` as 5.00 with no error, drop withCollapsedSigns.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": [...OPENS, ...REFUND].join("\n") },
    "main.bean",
  );
  const rawRead = [
    raw.getErrors().map((error) => error.message),
    read(raw.getDirectives()),
  ];
  raw.free();
  deepStrictEqual(
    rawRead,
    [
      [
        "parse errors in main.bean",
        "Transaction does not balance: residual -10.00 USD",
      ],
      ["Expenses:Food -5.00"],
    ],
    "the raw engine reads stacked signs now; drop withCollapsedSigns (w31-routine/227)",
  );

  const files = { "main.bean": LEDGER };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(
    [snapshot.errors.map((error) => error.message), read(snapshot.directives)],
    [
      [],
      [
        "Expenses:Food 5.00",
        ...FORMS.map(([, number]) => `Expenses:Food ${number}`),
        "Assets:Euro 10 @ 1.10",
      ],
    ],
    "each stacked or spaced sign reads as bean-check reads it, with no error (w31-routine/227)",
  );

  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: "synthetic/stacked-signs", userId: undefined };
  const rows = (
    await new LedgerShellService(repo, {} as never).queryShell({
      ...params,
      query: "SELECT account, sum(position) GROUP BY account ORDER BY account",
    })
  ).table?.rows;
  deepStrictEqual(
    rows,
    [
      ["Assets:Cash", { USD: "-4.00" }],
      ["Assets:Euro", { EUR: "10" }],
      ["Expenses:Food", { USD: "-7.00" }],
    ],
    "BQL sums the refund as a refund, as bean-query does (w31-routine/227)",
  );

  // The refund's detail opens on its text as written.
  const journal = new LedgerJournalService(repo, {} as never);
  const row = (await journal.getJournal(params)).data.find(
    (item) => (item as { narration?: string }).narration === REFUND[0].split('"')[3],
  ) as unknown as { entry_hash: string } | undefined;
  const context =
    row === undefined
      ? undefined
      : await journal.getContext({ ...params, entryHash: row.entry_hash });
  deepStrictEqual(
    context?.slice.split("\n").slice(0, 2),
    REFUND.slice(0, 2),
    "the refund's Entry Context opens its own text (w31-routine/227)",
  );

  // Every write preview and gate diffs this error list: appending the refund
  // adds no error, so it previews valid and commits.
  const before = OPENS.join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(`${before}\n${REFUND.join("\n")}`).toString(
            "base64",
          ),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [projected.errorsBefore, projected.newErrors],
    [0, []],
    "appending the refund previews no new error (w31-routine/227)",
  );
  console.log(
    "✓ stacked and spaced signs read as stock reads them, in checks, BQL, the journal and write previews (w31-routine/227)",
  );
}
