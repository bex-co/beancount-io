import { isValidLeafAccount, isValidRootAccount } from "../stock-account-names";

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
