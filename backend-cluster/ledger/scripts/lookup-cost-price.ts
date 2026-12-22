/**
 * The payee and narration lookups, served as a template for the next entry,
 * carry each posting's cost and its price's currency, on the live engine
 * through the real service (w31-routine/630). They dropped both:
 * `2 VTI {50.00 EUR} @ 55.00 EUR` read `price "55.00"` and no cost, and
 * `100.00 EUR @ 1.10 USD` read `price "1.10"`, so neither could be written
 * back. Fava's template keeps both (`2 VTI {50.00 EUR, 2026-12-20} @ 55.00
 * EUR`); the figures here are the journal's, a `{{…}}` cost and a `@@` price
 * per unit as stock divides them (w31-routine/265).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { singleFileRepoFactory } from "./single-file-repo";

/** The note's two QA transactions, then a total cost and a total price. */
const SOURCE = [
  'option "operating_currency" "USD"',
  "2026-12-01 open Assets:Bank:Checking",
  "2026-12-20 open Assets:Fx",
  "",
  '2026-12-20 * "qa-fx" "exchange"',
  "  Assets:Fx  100.00 EUR @ 1.10 USD",
  "  Assets:Bank:Checking  -110.00 USD",
  "",
  '2026-12-20 * "qa-fx" "lot"',
  "  Assets:Fx  2 VTI {50.00 EUR} @ 55.00 EUR",
  "  Assets:Fx  -100.00 EUR",
  "",
  '2026-12-21 * "qa-fx" "total"',
  "  Assets:Fx  0.7 DDD {{33.33 USD}} @@ 33.33 USD",
  "  Assets:Bank:Checking  -33.33 USD",
  "",
].join("\n");

const plain = { price: null, priceCurrency: null, cost: null };

export async function verifyLookupCostAndPrice(): Promise<void> {
  const service = new LedgerDataService(
    singleFileRepoFactory(SOURCE) as never,
    {} as never,
  );
  const ids = { ledgerId: "synthetic/lookup-cost-price", userId: undefined };
  const postings = async (narration: string) =>
    (await service.getNarrationTransactions({ ...ids, narration }))?.postings;

  deepStrictEqual(await postings("exchange"), [
    {
      account: "Assets:Fx",
      amount: "100.00",
      commodity: "EUR",
      price: "1.10",
      priceCurrency: "USD",
      cost: null,
    },
    {
      account: "Assets:Bank:Checking",
      amount: "-110.00",
      commodity: "USD",
      ...plain,
    },
  ]);
  deepStrictEqual(await postings("lot"), [
    {
      account: "Assets:Fx",
      amount: "2",
      commodity: "VTI",
      price: "55.00",
      priceCurrency: "EUR",
      cost: {
        number: "50.00",
        currency: "EUR",
        date: "2026-12-20",
        label: null,
      },
    },
    { account: "Assets:Fx", amount: "-100.00", commodity: "EUR", ...plain },
  ]);
  const perUnit = "47.61428571428571428571428571";
  deepStrictEqual(await postings("total"), [
    {
      account: "Assets:Fx",
      amount: "0.7",
      commodity: "DDD",
      price: perUnit,
      priceCurrency: "USD",
      cost: {
        number: perUnit,
        currency: "USD",
        date: "2026-12-21",
        label: null,
      },
    },
    {
      account: "Assets:Bank:Checking",
      amount: "-33.33",
      commodity: "USD",
      ...plain,
    },
  ]);
  console.log(
    "✓ payee and narration templates carry each posting's cost and price currency (w31-routine/630)",
  );
}
