import { describe, expect, it } from "vitest";
import {
  postingsFromTemplate,
  type TemplatePosting,
} from "../transaction-template";

const posting = (
  account: string,
  amount: string,
  commodity = "USD",
  price: string | null = null,
): TemplatePosting => ({ account, amount, commodity, price });
const anyAccount = () => true;

describe("postingsFromTemplate (w5/1270)", () => {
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
