/**
 * Fava's autocomplete reads over transactions the ledger did not book, on the
 * live engine through the worker pool (w31-routine/215). Stock leaves out of its
 * entries a transaction it cannot categorize (two postings with no amount, a
 * cost whose currency nothing gives) and keeps one whose booking fails with
 * no postings. Fava's payee, narration, currency, tag, link and year lists and
 * its payee account ranking read only those entries; the ledger read every
 * transaction it kept in its stream.
 *
 * The lists below are Fava 1.31's on the same text. The templates differ on
 * purpose: where Fava returns a kept transaction with no postings, the ledger
 * returns the last booked one, or null.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { singleFileRepoFactory } from "./single-file-repo";

type Data = LedgerDataService;
type Read = [string, (data: Data, ids: typeof IDS) => Promise<unknown>, unknown];

const IDS = { ledgerId: "synthetic/unbooked-attributes", userId: undefined };

const leg = (account: string, amount: string, commodity: string) => ({
  account,
  amount,
  commodity,
  price: null,
  priceCurrency: null,
  cost: null,
});

const TWO_BLANKS = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Card",
  '2026-01-01 open Assets:Broker "FIFO"',
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Expenses:Dining",
  "",
  '2026-01-05 * "Acme" "Lunch" #work',
  "  Expenses:Food  10 EUR",
  "  Assets:Cash",
  "",
  '2026-01-06 * "Broker Co" "Buy"',
  "  Assets:Broker  5 QAX {10 USD}",
  "  Assets:Cash  -50 USD",
  "",
  '2026-02-03 * "Broker Co" "Sell ghost" ^ghost',
  "  Assets:Broker  -5 QAX {99 USD}",
  "  Assets:Card  495 USD",
  "",
  '2027-02-01 * "Acme" "Lunch" #oops',
  "  Expenses:Dining",
  "  Assets:Card",
  "",
].join("\n");

const UNSETTLED_COST = [
  "2026-01-01 open Assets:Cash",
  "2026-01-01 open Assets:Broker",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Income:Gains",
  "",
  '2026-01-05 * "Acme" "Lunch"',
  "  Expenses:Food  10 USD",
  "  Assets:Cash",
  "",
  '2026-02-03 * "Bolt" "Sell nothing" ^bolt',
  "  Assets:Broker  -5 HOOL {}",
  "  Assets:Cash  500 USD",
  "  Income:Gains",
  "",
  '2027-02-01 * "Acme" "Lunch" #oops',
  "  Assets:Broker  5 HOOL {}",
  "  Assets:Cash",
  "",
].join("\n");

const CASES: Array<[string, string, Read[]]> = [
  [
    "a lunch with two postings that have no amount, and a sale that matches no lot",
    TWO_BLANKS,
    [
      [
        "Acme's template",
        (data, ids) => data.getPayeeTransactions({ ...ids, payee: "Acme" }),
        {
          date: "2026-01-05",
          payee: "Acme",
          narration: "Lunch",
          tags: ["work"],
          links: [],
          postings: [
            leg("Expenses:Food", "10", "EUR"),
            leg("Assets:Cash", "-10", "EUR"),
          ],
        },
      ],
      [
        "Broker Co's template",
        (data, ids) => data.getPayeeTransactions({ ...ids, payee: "Broker Co" }),
        {
          date: "2026-01-06",
          payee: "Broker Co",
          narration: "Buy",
          tags: [],
          links: [],
          postings: [
            {
              ...leg("Assets:Broker", "5", "QAX"),
              cost: {
                number: "10",
                currency: "USD",
                date: "2026-01-06",
                label: null,
              },
            },
            leg("Assets:Cash", "-50", "USD"),
          ],
        },
      ],
      [
        "the sale's narration template",
        (data, ids) =>
          data.getNarrationTransactions({ ...ids, narration: "Sell ghost" }),
        null,
      ],
      [
        "Acme's accounts",
        (data, ids) => data.getPayeeAccounts({ ...ids, payee: "Acme" }),
        [
          "Assets:Cash",
          "Expenses:Food",
          "Assets:Broker",
          "Assets:Card",
          "Expenses:Dining",
        ],
      ],
      ["payees", (data, ids) => data.getPayees(ids), ["Broker Co", "Acme"]],
      [
        "narrations",
        (data, ids) => data.getNarrations(ids),
        ["Sell ghost", "Buy", "Lunch"],
      ],
      [
        "currencies",
        (data, ids) => data.getCurrencies(ids),
        ["USD", "EUR", "QAX"],
      ],
      ["tags", (data, ids) => data.getTags(ids), ["work"]],
      ["links", (data, ids) => data.getLinks(ids), ["ghost"]],
      ["years", (data, ids) => data.getYears(ids), ["2026"]],
    ],
  ],
  [
    "a buy whose cost currency nothing gives, and a sale with two numbers missing",
    UNSETTLED_COST,
    [
      [
        "the lunch's narration template",
        (data, ids) => data.getNarrationTransactions({ ...ids, narration: "Lunch" }),
        {
          date: "2026-01-05",
          payee: "Acme",
          narration: "Lunch",
          tags: [],
          links: [],
          postings: [
            leg("Expenses:Food", "10", "USD"),
            leg("Assets:Cash", "-10", "USD"),
          ],
        },
      ],
      [
        "Bolt's template",
        (data, ids) => data.getPayeeTransactions({ ...ids, payee: "Bolt" }),
        null,
      ],
      [
        "Acme's accounts",
        (data, ids) => data.getPayeeAccounts({ ...ids, payee: "Acme" }),
        ["Assets:Cash", "Expenses:Food", "Assets:Broker", "Income:Gains"],
      ],
      ["payees", (data, ids) => data.getPayees(ids), ["Bolt", "Acme"]],
      [
        "narrations",
        (data, ids) => data.getNarrations(ids),
        ["Sell nothing", "Lunch"],
      ],
      ["currencies", (data, ids) => data.getCurrencies(ids), ["USD"]],
      ["tags", (data, ids) => data.getTags(ids), []],
      ["links", (data, ids) => data.getLinks(ids), ["bolt"]],
      ["years", (data, ids) => data.getYears(ids), ["2026"]],
    ],
  ],
];

export async function verifyUnbookedAttributes(): Promise<void> {
  for (const [what, ledger, reads] of CASES) {
    const data = new LedgerDataService(
      singleFileRepoFactory(ledger) as never,
      {} as never,
    );
    for (const [read, call, fava] of reads) {
      deepStrictEqual(
        await call(data, IDS),
        fava,
        `${what}: ${read} read as Fava 1.31 reads them (w31-routine/215)`,
      );
    }
  }
  console.log(
    "✓ a transaction the ledger did not book is no template, and Fava's lists read only what stock keeps of it (w31-routine/215)",
  );
}
