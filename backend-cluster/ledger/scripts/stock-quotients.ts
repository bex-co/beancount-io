/**
 * A division in ledger text on the live engine through the real services
 * (w31-routine/228). Beancount evaluates `5 / 2` with Python's `Decimal` as `2.5`, an
 * exact quotient at the fewest places that hold it near the ideal exponent and
 * an inexact one at 28 significant digits, and infers tolerance from those
 * places. rustledger 0.24.0 booked `2.50`, `2.0` for `0.5 / 0.25` and 29 digits
 * of `10 / 3`, so `5 / 2 USD` against `-2.54 USD` was refused unbalanced where
 * stock reads it clean, and `0.5 / 0.25 USD` against `-2.04 USD` read clean
 * where stock refuses it. The parse hands the engine stock's number
 * (`withStockQuotients`).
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
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Assets:Euro",
  "2026-01-01 open Expenses:Food",
  "",
];

/** The note's repro: clean in stock, inside the ±0.05 that `2.5` gives. */
const SPLIT = [
  '2026-02-01 * "Shop" "split"',
  "  Expenses:Food  5 / 2 USD",
  "  Assets:Cash   -2.54 USD",
  "",
];

const LEDGER = [
  ...OPENS,
  ...SPLIT,
  "2026-02-02 balance Assets:Cash  -5 / 2 USD",
  "",
  '2026-02-03 * "Broker" "a third each"',
  "  Assets:Broker  3 VTI {100 / 3 USD}",
  "  Assets:Euro    2 EUR @ 5 / 4 USD",
  "  Assets:Cash   -102.50 USD",
  "",
  '2026-02-04 * "Shop" "the other way"',
  "  Expenses:Food  0.5 / 0.25 USD",
  "  Assets:Cash   -2.04 USD",
  "",
  '2026-02-05 * "Shop" "thirds"',
  "  Expenses:Food  10 / 3 USD",
  "  Expenses:Food  10 / 3 USD",
  "  Expenses:Food  10 / 3 USD",
  "  Assets:Cash   -10 USD",
  "",
].join("\n");

const THIRD = "3.333333333333333333333333333";

const read = (directives: DirectiveJson[]) =>
  directives.flatMap((directive) => {
    if (directive.type === "balance") {
      return [`balance ${directive.amount.number}`];
    }
    if (directive.type !== "transaction") return [];
    return directive.postings
      .filter((posting) => posting.account !== "Assets:Cash")
      .map((posting) => {
        const cost = posting.cost?.number;
        return [
          `${posting.account} ${posting.units?.number}`,
          cost?.kind === "per_unit" ? ` {${cost.value}}` : "",
          posting.price ? ` @ ${posting.price.number}` : "",
        ].join("");
      });
  });

export async function verifyStockQuotients(): Promise<void> {
  // Since 0.25 the raw engine books `5 / 2` as 2.5 and reads the split clean,
  // as stock does (w6/m14). withStockQuotients stays: the engine still keeps
  // 29 digits of a quotient inside a sum (`6.0 + 0.25 / 3` is
  // `6.0833333333333333333333333333`, stock's `6.083333333333333333333333333`)
  // and a product's trailing zeros (`100/0.25 * 3.333` is `1333.200`, stock's
  // `1333.2`) (w6/m14 t009).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": [...OPENS, ...SPLIT].join("\n") },
    "main.bean",
  );
  const rawRead = [
    raw.getErrors().map((error) => error.message),
    read(raw.getDirectives()),
  ];
  raw.free();
  deepStrictEqual(
    rawRead,
    [[], ["Expenses:Food 2.5"]],
    "the raw engine reads 5 / 2 as stock does (w31-routine/228)",
  );

  const files = { "main.bean": LEDGER };
  const snapshot = await parseLedgerFiles(files, "main.bean");
  deepStrictEqual(
    [
      snapshot.errors.map((error) => `${error.line} ${error.message}`),
      read(snapshot.directives),
    ],
    [
      [
        "18 Transaction does not balance: residual -0.04 USD",
        "22 Transaction does not balance: residual -1E-27 USD",
      ],
      [
        "Expenses:Food 2.5",
        "balance -2.5",
        "Assets:Broker 3 {33.33333333333333333333333333}",
        "Assets:Euro 2 @ 1.25",
        "Expenses:Food 2",
        ...Array<string>(3).fill(`Expenses:Food ${THIRD}`),
      ],
    ],
    "each quotient reads as bean-check reads it: the split and the balance clean, the other two refused (w31-routine/228)",
  );

  const repo = fileMapRepoFactory(files) as never;
  const params = { ledgerId: "synthetic/stock-quotients", userId: undefined };
  const rows = (
    await new LedgerShellService(repo, {} as never).queryShell({
      ...params,
      query:
        "SELECT account, number WHERE account ~ '^(Expenses|Assets:Broker)' ORDER BY date, account",
    })
  ).table?.rows;
  deepStrictEqual(
    rows,
    [
      ["Expenses:Food", "2.5"],
      ["Assets:Broker", "3"],
      ["Expenses:Food", "2"],
      ...Array<string[]>(3).fill(["Expenses:Food", THIRD]),
    ],
    "BQL reads each quotient as bean-query does (w31-routine/228)",
  );

  // The split's detail opens on its text as written.
  const journal = new LedgerJournalService(repo, {} as never);
  const row = (await journal.getJournal(params)).data.find(
    (item) => (item as { narration?: string }).narration === "split",
  ) as unknown as { entry_hash: string } | undefined;
  const context =
    row === undefined
      ? undefined
      : await journal.getContext({ ...params, entryHash: row.entry_hash });
  deepStrictEqual(
    context?.slice.split("\n").slice(0, 3),
    SPLIT.slice(0, 3),
    "the split's Entry Context opens its own text (w31-routine/228)",
  );

  // Every write preview and gate diffs this error list: appending the split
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
          content: Buffer.from(`${before}\n${SPLIT.join("\n")}`).toString(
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
    "appending the split previews no new error (w31-routine/228)",
  );
  console.log(
    "✓ a division reads as stock reads it, in checks, BQL, the journal and write previews (w31-routine/228)",
  );
}
