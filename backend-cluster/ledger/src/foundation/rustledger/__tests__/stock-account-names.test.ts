import type { BeancountError } from "@rustledger/wasm";
import { deriveReportAccounts } from "../beancount-options";
import {
  isValidLeafAccount,
  isValidRootAccount,
  refusedAccountOptions,
  withRefusedOptions,
} from "../stock-account-names";

describe("Beancount's account rules", () => {
  it.each([
    ["Assets", true],
    ["Ausgaben", true],
    ["Расходы", true],
    ["Ǆx", true],
    ["My-Assets2", true],
    ["支出", false],
    ["ǅx", false],
    ["assets", false],
    ["1Assets", false],
    ["As sets", false],
    ["As:sets", false],
    ["Café", false],
    ["", false],
  ])("is_valid_root(%j) is %s", (value, valid) => {
    expect(isValidRootAccount(value)).toBe(valid);
  });

  it.each([
    ["Opening-Balances", true],
    ["Earnings:Current", true],
    ["401k", true],
    ["Earnings:1本", true],
    ["收益", false],
    ["Earnings:本期", false],
    ["ǅx", false],
    ["earnings", false],
    ["Earnings:", false],
    ["Café", false],
    ["", false],
  ])("is_valid_leaf(%j) is %s", (value, valid) => {
    expect(isValidLeafAccount(value)).toBe(valid);
  });
});

const option = (name: string, value: string) => `option "${name}" "${value}"\n`;
const refusedIn = (source: string) =>
  refusedAccountOptions(source, "main.bean");

describe("refusedAccountOptions", () => {
  it("names a refused root on its line", () => {
    expect(
      refusedIn(`; books\n${option("name_expenses", "支出")}`),
    ).toMatchObject([
      {
        code: "E7008",
        severity: "error",
        file: "main.bean",
        line: 2,
        message:
          "Invalid account type name: '支出' must start with a capital letter, so the reports keep the previous name and leave its accounts out",
      },
    ]);
  });

  it("has words of its own for a leaf", () => {
    expect(
      refusedIn(option("account_current_earnings", "Earnings:本期")),
    ).toMatchObject([
      {
        code: "E7002",
        line: 1,
        message:
          "Invalid leaf account name: each part of 'Earnings:本期' must start with a capital letter or a digit, so the reports keep the previous name",
      },
    ]);
  });

  const reportsOf = (source: string) =>
    deriveReportAccounts({ source, operatingCurrencies: [] });

  it.each([
    "name_assets",
    "name_liabilities",
    "name_equity",
    "name_income",
    "name_expenses",
    "account_previous_balances",
    "account_previous_earnings",
    "account_current_earnings",
    "account_current_conversions",
    "account_unrealized_gains",
  ])("reports %s exactly when the reports do not take it", (name) => {
    expect(reportsOf(option(name, "支出"))).toEqual(reportsOf(""));
    expect(refusedIn(option(name, "支出"))).toHaveLength(1);
    expect(reportsOf(option(name, "Расходы"))).not.toEqual(reportsOf(""));
    expect(refusedIn(option(name, "Расходы"))).toEqual([]);
  });

  it.each(["account_rounding", "account_previous_conversions", "title"])(
    "says nothing of %s, which no report reads an account from",
    (name) => {
      expect(reportsOf(option(name, "支出"))).toEqual(reportsOf(""));
      expect(refusedIn(option(name, "支出"))).toEqual([]);
    },
  );
});

describe("withRefusedOptions", () => {
  const engine = (code: string, line: number, file = "main.bean") =>
    ({ code, line, file, message: "the engine's" }) as BeancountError;
  const refused = refusedIn(option("name_expenses", "支出").repeat(2));

  it("adds none that the engine reports itself", () => {
    const errors = [engine("E7008", 1), engine("E7008", 2)];
    expect(withRefusedOptions(errors, refused)).toEqual(errors);
  });

  it("tells the engine's report from others on that line", () => {
    const errors = [
      engine("E7003", 1),
      engine("E7002", 1),
      engine("E7008", 1, "a.bean"),
      engine("E7008", 2),
    ];
    expect(withRefusedOptions(errors, refused)).toEqual([
      ...errors,
      refused[0],
    ]);
  });
});
