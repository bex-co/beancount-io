import fs from "fs";
import path from "path";
import {
  openCurrenciesOf,
  refusesCurrency,
} from "../../../common/account-currencies";
import {
  budgetCurrencyOptions,
  budgetStartCurrency,
} from "../currency-options";

// w23-routine/319: an account opened for JPY only (or VACHR only) started its
// budget in the ledger's USD, nothing flagged it, and the server refused it at
// Done: "… is opened for JPY only, so a USD budget … would match no spending".
// JPY was not on the wheel either, because only the `open` names it.
describe("the currency a budget starts in", () => {
  it("is the account's only open currency, whatever it holds", () => {
    expect(budgetStartCurrency(["JPY"], undefined, "USD")).toBe("JPY");
    // A commodity the `open` names is still the only currency it takes.
    expect(budgetStartCurrency(["VACHR"], undefined, "USD")).toBe("VACHR");
    expect(budgetStartCurrency(["IRAUSD"], undefined, "USD")).toBe("IRAUSD");
    expect(budgetStartCurrency(["USD"], "USD", "USD")).toBe("USD");
  });

  it("is the first open currency when they leave out the ledger's default", () => {
    expect(budgetStartCurrency(["EUR", "GBP"], undefined, "USD")).toBe("EUR");
    // Ahead of a held one, as the order says.
    expect(budgetStartCurrency(["EUR", "GBP"], "GBP", "USD")).toBe("EUR");
  });

  it("is the one held national currency next, if the open allows it", () => {
    expect(budgetStartCurrency(["USD", "JPY"], "JPY", "USD")).toBe("JPY");
    // Never a held currency the open refuses.
    expect(budgetStartCurrency(["USD", "EUR"], "GBP", "USD")).toBe("USD");
  });

  it("keeps w21/946 for an account whose open names none", () => {
    expect(budgetStartCurrency([], "JPY", "USD")).toBe("JPY");
    expect(budgetStartCurrency([], undefined, "USD")).toBe("USD");
  });

  it("waits for the ledger's default only when the account cannot settle it", () => {
    expect(budgetStartCurrency(["JPY"], undefined, "")).toBe("JPY");
    expect(budgetStartCurrency(["USD", "JPY"], "JPY", "")).toBe("JPY");
    expect(budgetStartCurrency(["USD", "EUR"], undefined, "")).toBe("");
    expect(budgetStartCurrency([], undefined, "")).toBe("");
  });
});

describe("the currencies Add Budget offers for an account", () => {
  it("puts what the account's open allows first", () => {
    expect(
      budgetCurrencyOptions(
        ["USD"],
        "JPY",
        ["USD", "GLD", "IRAUSD"],
        [],
        ["JPY"],
      ),
    ).toEqual(["JPY", "USD", "GLD", "IRAUSD"]);
    expect(
      budgetCurrencyOptions(
        ["USD"],
        "USD",
        ["USD", "EUR", "GBP"],
        [],
        ["GBP", "USD"],
      ),
    ).toEqual(["GBP", "USD", "EUR"]);
  });

  it("is unchanged for an account whose open names none", () => {
    expect(
      budgetCurrencyOptions(["USD"], "USD", ["USD", "JPY"], [], []),
    ).toEqual(budgetCurrencyOptions(["USD"], "USD", ["USD", "JPY"]));
  });
});

describe("the open currencies read", () => {
  it("keeps the accounts whose open names currencies, in its order", () => {
    const allowed = openCurrenciesOf([
      { account: "Expenses:Travel:Japan", currencies: ["JPY"] },
      { account: "Expenses:Vacation", currencies: ["VACHR"] },
      { account: "Assets:Wise", currencies: ["GBP", "EUR"] },
      { account: "Expenses:Food:Groceries", currencies: [] },
    ]);
    expect([...allowed.entries()]).toEqual([
      ["Expenses:Travel:Japan", ["JPY"]],
      ["Expenses:Vacation", ["VACHR"]],
      ["Assets:Wise", ["GBP", "EUR"]],
    ]);
  });

  it("is empty with nothing read", () => {
    expect(openCurrenciesOf(undefined).size).toBe(0);
    expect(openCurrenciesOf(null).size).toBe(0);
    expect(
      openCurrenciesOf([{ account: "Expenses:Food", currencies: null }]).size,
    ).toBe(0);
  });
});

describe("the notice under Currency", () => {
  it("shows for a currency the account's open refuses", () => {
    expect(refusesCurrency(["JPY"], "USD")).toBe(true);
    expect(refusesCurrency(["EUR", "GBP"], " USD ")).toBe(true);
  });

  it("stays away for an allowed or blank currency, or an account that takes any", () => {
    expect(refusesCurrency(["JPY"], "JPY")).toBe(false);
    expect(refusesCurrency(["JPY"], " JPY ")).toBe(false);
    expect(refusesCurrency(["JPY"], "")).toBe(false);
    expect(refusesCurrency([], "USD")).toBe(false);
  });
});

describe("Add Budget's form", () => {
  const src = fs
    .readFileSync(path.join(__dirname, "..", "add-budget-screen.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("starts the currency from the account's open, its held one, then the ledger", () => {
    expect(src.includes("useAccountOpenCurrencies(ledgerId)")).toBe(true);
    expect(
      src.includes(
        "constunpickedCurrency=budgetStartCurrency(accountAllows,accountOnlyCurrency(account,held),",
      ) && src.includes("constcurrency=pickedCurrency||unpickedCurrency;"),
    ).toBe(true);
  });

  it("offers the account's currencies and says before Done when it refuses one", () => {
    expect(src.includes("typedCurrencies,accountAllows,)")).toBe(true);
    expect(
      src.includes("refusesCurrency(accountAllows,currency)") &&
        src.includes('t("budgetCurrencyNotAllowed"'),
    ).toBe(true);
  });
});
