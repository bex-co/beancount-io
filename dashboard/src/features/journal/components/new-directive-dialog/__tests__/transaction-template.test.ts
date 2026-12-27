import { describe, expect, it } from "vitest";
import {
  postingsFromJournalTemplate,
  postingsFromTemplate,
  type TemplatePosting,
} from "../transaction-template";
import { DirectiveType } from "@/common/types/journal";

const posting = (
  account: string,
  amount: string,
  commodity = "USD",
  price: string | null = null,
): TemplatePosting => ({ account, amount, commodity, price });
const anyAccount = () => true;

describe("postingsFromTemplate (w5/1270)", () => {
  it.each([
    [
      "LF",
      '2026-04-04 * "Purchase"\n  Assets:Cash\n  Assets:Broker  10 VTI {{1800.00 EUR}}',
    ],
    // The last line comes with the \r of its line break (w23-routine/513).
    [
      "CRLF",
      '2026-04-04 * "Purchase"\r\n  Assets:Cash\r\n  Assets:Broker  10 VTI {{1800.00 EUR}}\r',
    ],
  ])(
    "reads the last posting's total cost in a file with %s line endings",
    (_, text) => {
      const draft = postingsFromJournalTemplate(
        {
          entry_hash: "fixture-purchase",
          directive_type: DirectiveType.TRANSACTION,
          date: "2026-04-04",
          flag: "*",
          tags: [],
          links: [],
          source: { text },
          postings: [
            {
              account: "Assets:Cash",
              units: { number: "-1800.00", currency: "EUR" },
            },
            {
              account: "Assets:Broker",
              units: { number: "10", currency: "VTI" },
              cost: { number: "180.00", currency: "EUR", date: "2026-04-04" },
            },
          ],
        },
        "USD",
        () => true,
      );
      expect(draft[1]?.amount).toBe("10 VTI {{1800.00 EUR}}");
    },
  );

  it.each([
    "Assets:Broker",
    // A file can open each of these, and no form may (w23-routine/584).
    "Assets:银行",
    "Assets:Bank:épargne",
    "Expenses:食物",
    "Assets:Cash:🍕",
    "Assets:Bank:۱۲۳۴",
  ])(
    "keeps the total cost of a source purchase on %s without reusing its booked lot date",
    (account) => {
      const draft = postingsFromJournalTemplate(
        {
          entry_hash: "fixture-purchase",
          directive_type: DirectiveType.TRANSACTION,
          date: "2026-04-04",
          flag: "*",
          tags: [],
          links: [],
          source: {
            text: `2026-04-04 * "Purchase"\n  ${account}  10 VTI {{1800.00 EUR}}\n  Assets:Cash`,
          },
          postings: [
            {
              account,
              units: { number: "10", currency: "VTI" },
              cost: { number: "180.00", currency: "EUR", date: "2026-04-04" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1800.00", currency: "EUR" },
            },
          ],
        },
        "USD",
        () => true,
      );
      expect(draft).toEqual([
        { account, amount: "10 VTI {{1800.00 EUR}}", currency: "VTI" },
        { account: "Assets:Cash", amount: "-1800.00", currency: "EUR" },
      ]);
    },
  );

  // A posting flag other than * or ! (the ledger's grammar also reads a
  // capital letter such as P, and & ? %), as in the last line of w23-routine/584.
  it.each(["P", "&", "?", "%", "#"])(
    "keeps the total cost of a source purchase whose posting is flagged %s",
    (flag) => {
      const draft = postingsFromJournalTemplate(
        {
          entry_hash: "fixture-purchase",
          directive_type: DirectiveType.TRANSACTION,
          date: "2026-04-04",
          flag: "*",
          tags: [],
          links: [],
          source: {
            text: `2026-04-04 * "Purchase"\n  ${flag} Assets:Broker  10 HOOL {{1500 USD}}\n  Assets:Cash  -1500 USD`,
          },
          postings: [
            {
              account: "Assets:Broker",
              units: { number: "10", currency: "HOOL" },
              cost: { number: "150", currency: "USD", date: "2026-04-04" },
            },
            {
              account: "Assets:Cash",
              units: { number: "-1500", currency: "USD" },
            },
          ],
        },
        "USD",
        () => true,
      );
      expect(draft[0]?.amount).toBe("10 HOOL {{1500 USD}}");
    },
  );

  it("copies a split that balances in each currency", () => {
    expect(
      postingsFromTemplate(
        [
          posting("Assets:Bank:Checking", "-100.00"),
          posting("Expenses:Food", "60.00"),
          posting("Expenses:Home", "40.00"),
        ],
        "USD",
        anyAccount,
      ),
    ).toEqual([
      { account: "Assets:Bank:Checking", amount: "-100.00", currency: "USD" },
      { account: "Expenses:Food", amount: "60.00", currency: "USD" },
      { account: "Expenses:Home", amount: "40.00", currency: "USD" },
    ]);
  });

  it("fills only the accounts of a conversion at a price", () => {
    expect(
      postingsFromTemplate(
        [
          posting("Assets:Cash:EUR", "-100", "EUR", "1.10"),
          posting("Expenses:Travel", "110.00"),
        ],
        "USD",
        anyAccount,
      ),
    ).toEqual([
      { account: "Assets:Cash:EUR", amount: "", currency: "EUR" },
      { account: "Expenses:Travel", amount: "", currency: "USD" },
    ]);
  });

  it("fills only the accounts of a purchase at cost, which the lookup does not carry", () => {
    expect(
      postingsFromTemplate(
        [
          posting("Assets:Broker:VTI", "10", "VTI"),
          posting("Assets:Broker:Cash", "-1000.00"),
          posting("Expenses:Fees", "5.00", "EUR"),
          posting("Assets:Cash:EUR", "-5.00", "EUR"),
        ],
        "USD",
        anyAccount,
      ),
    ).toEqual([
      { account: "Assets:Broker:VTI", amount: "", currency: "VTI" },
      { account: "Assets:Broker:Cash", amount: "", currency: "USD" },
      { account: "Expenses:Fees", amount: "5.00", currency: "EUR" },
      { account: "Assets:Cash:EUR", amount: "-5.00", currency: "EUR" },
    ]);
  });

  it("leaves out an account it may not name, with its amount", () => {
    expect(
      postingsFromTemplate(
        [
          posting("Liabilities:OldCard", "-20"),
          posting("Expenses:Gifts", "20"),
        ],
        "USD",
        (account) => account !== "Liabilities:OldCard",
      ),
    ).toEqual([
      { account: "", amount: "", currency: "USD" },
      { account: "Expenses:Gifts", amount: "20", currency: "USD" },
    ]);
  });

  it("keeps the form's two rows for a transaction with one posting", () => {
    expect(
      postingsFromTemplate([posting("Assets:Cash", "0")], "USD", anyAccount),
    ).toEqual([
      { account: "Assets:Cash", amount: "0", currency: "USD" },
      { account: "", amount: "", currency: "USD" },
    ]);
  });
});
