/**
 * A transaction entered twice, the second copy spelled otherwise, on the live
 * engine through the real services (w31-routine/646). Beancount's
 * `noduplicates` compares a transaction by its fields after booking, its
 * postings, tags and links each as a set; rustledger 0.24.0 compared the
 * postings in the order written and a `@@` total as written, so a copy with
 * its legs swapped read clean and a write that added it passed every gate,
 * and a copy it did catch but whose text read otherwise (`txn` for `*`, a
 * lot's date written out) had no file or line. 0.25 compares as stock
 * does, but can mark the other copy of a pair in two files.
 * `noduplicates.ts` compares and marks as stock does.
 *
 * The answers below are stock `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { committingRepo } from "./entry-move";

const HEAD = [
  'option "operating_currency" "USD"',
  'plugin "beancount.plugins.noduplicates"',
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Bank",
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Income:Gains",
  "",
];
const LATTE = '2026-02-03 * "Cafe" "Latte"';
const CASH = "  Assets:Cash  -4.50 USD";
const FOOD = "  Expenses:Food  4.50 USD";
/** The note's pair: the second copy, its legs swapped, on line 13. */
const SWAPPED = [...HEAD, LATTE, CASH, FOOD, "", LATTE, FOOD, CASH, ""];
const REPEATED = 'Duplicate transaction: 2026-02-03 "Latte"';
const fx = (price: string) => [
  '2026-02-04 * "FX"',
  `  Assets:Bank  10 EUR ${price}`,
  "  Assets:Cash  -11 USD",
  "",
];
const buy = (cost: string) => [
  '2026-02-03 * "Buy"',
  `  Assets:Broker  10 HOOL ${cost}`,
  "  Assets:Cash  -50.00 USD",
  "",
];
const sale = (cost: string) => [
  '2026-02-05 * "Sell"',
  `  Assets:Broker  -2 HOOL ${cost} @ 6.00 USD`,
  "  Assets:Cash  12.00 USD",
  "  Income:Gains  -2.00 USD",
  "",
];

/** Each `noduplicates` error as `file:line`. */
async function duplicates(files: Record<string, string>): Promise<string[]> {
  const snapshot = await parseLedgerFiles(files, "main.bean", {
    today: "2099-01-01",
  });
  return snapshot.errors
    .filter((error) => /^Duplicate (?:transaction|entry)/u.test(error.message))
    .map((error) => `${error.file}:${error.line}`);
}

export async function verifyDuplicateTransactions(): Promise<void> {
  // Since 0.25 the raw engine flags every copy below too, but sorts one day's
  // transactions file by file, where Beancount sorts them by line number: of
  // a pair in two files it can mark the other copy. Once it marks stock's,
  // check the rows below against it before dropping the transaction
  // comparison in noduplicates.ts.
  const included = {
    "main.bean": [...HEAD, 'include "inc.bean"', LATTE, CASH, FOOD].join("\n"),
    "inc.bean": ['2026-02-03 txn "Cafe" "Latte"', FOOD, CASH].join("\n"),
  };
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(included, "main.bean");
  const rawErrors = raw
    .getErrors()
    .filter((error) => /duplicate/iu.test(error.message))
    .map((error) => `${error.file}:${error.line} ${error.message}`);
  raw.free();
  deepStrictEqual(
    rawErrors,
    ['inc.bean:1 Duplicate entry: 2026-02-03 "Latte"'],
    "the raw engine marks another copy of a transaction repeated across files now; check noduplicates.ts against it (w31-routine/646)",
  );

  const main = (...lines: string[]) => ({
    "main.bean": [...HEAD, ...lines].join("\n"),
  });
  const rows: [string, Record<string, string>, string[]][] = [
    ["legs swapped", { "main.bean": SWAPPED.join("\n") }, ["main.bean:13"]],
    [
      "two of three legs swapped and a leg left out",
      main(
        LATTE,
        "  Assets:Cash  -5.50 USD",
        FOOD,
        "  Expenses:Food  1.00 USD",
        "",
        LATTE,
        "  Expenses:Food  1.00 USD",
        FOOD,
        "  Assets:Cash",
        "",
      ),
      ["main.bean:14"],
    ],
    [
      "a buy at cost, swapped",
      main(
        ...buy("{5.00 USD}"),
        '2026-02-03 * "Buy"',
        "  Assets:Cash  -50.00 USD",
        "  Assets:Broker  10 HOOL {5.00 USD}",
        "",
      ),
      ["main.bean:13"],
    ],
    [
      "`@@ 11 USD`, `@ 1.10 USD` and `@ 1.1 USD`: stock's 11 / 10 is 1.1",
      main(...fx("@@ 11 USD"), ...fx("@ 1.10 USD"), ...fx("@ 1.1 USD")),
      ["main.bean:17"],
    ],
    [
      "`@@ 11.00 USD` and `@ 1.10 USD`",
      main(...fx("@@ 11.00 USD"), ...fx("@ 1.10 USD")),
      ["main.bean:13"],
    ],
    [
      "`txn` for `*`, tags and links in another order",
      main(
        `${LATTE} #a #b ^x`,
        CASH,
        FOOD,
        "",
        '2026-02-03 txn "Cafe" "Latte" ^x #b #a',
        FOOD,
        CASH,
        "",
      ),
      ["main.bean:13"],
    ],
    [
      "a pushtag's tag for one on the header",
      main(
        `${LATTE} #trip`,
        CASH,
        FOOD,
        "",
        "pushtag #trip",
        LATTE,
        FOOD,
        CASH,
        "poptag #trip",
        "",
      ),
      ["main.bean:14"],
    ],
    [
      "a lot's date written out, a sale's `{}` and its lot's cost or date",
      main(
        ...buy("{5.00 USD}"),
        ...buy("{5.00 USD, 2026-02-03}"),
        ...sale("{}"),
        ...sale("{5.00 USD}"),
        ...sale("{2026-02-03}"),
      ),
      ["main.bean:13", "main.bean:22", "main.bean:27"],
    ],
    [
      "a copy in an included file, on a lower line",
      included,
      ["main.bean:10"],
    ],
    [
      "`4.5` for `4.50`, `!` for `*` and a `\"\"` payee for none tell copies apart",
      main(
        '2026-02-03 * "Latte"',
        CASH,
        FOOD,
        "",
        '2026-02-03 * "Latte"',
        "  Assets:Cash  -4.5 USD",
        "  Expenses:Food  4.5 USD",
        "",
        '2026-02-03 ! "Latte"',
        CASH,
        FOOD,
        "",
        '2026-02-03 * "" "Latte"',
        CASH,
        FOOD,
        "",
      ),
      [],
    ],
  ];
  for (const [name, files, expected] of rows) {
    deepStrictEqual(
      (await duplicates(files)).sort(),
      expected,
      `${name}: bean-check 3.2.3's duplicate errors (w31-routine/646)`,
    );
  }

  // Every write preview and gate diffs this error list: appending the
  // swapped copy is a new error on its line, and the write is refused.
  const before = [...HEAD, LATTE, CASH, FOOD, ""].join("\n");
  const { factory } = committingRepo({ "main.bean": before });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/duplicate-transactions",
    userId: undefined,
  };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(SWAPPED.join("\n")).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.message,
        error.source?.lineno,
      ]),
    ],
    [0, [[REPEATED, 13]]],
    "the swapped copy previews one new duplicate error on its line (w31-routine/646)",
  );
  let refusal: unknown;
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = error;
  }
  deepStrictEqual(
    refusal instanceof Error && refusal.message.includes(REPEATED),
    true,
    `the write is refused without allowInvalid (got ${String(refusal)})`,
  );
  console.log(
    "✓ a transaction entered twice, its legs swapped or its price written per unit, is flagged on the copy bean-check flags, and a write that adds one is refused (w31-routine/646)",
  );
}
