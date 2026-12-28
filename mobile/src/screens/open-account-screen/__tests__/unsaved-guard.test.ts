import fs from "fs";
import path from "path";

// w21/631: Open Account and Add Budget dropped a typed name or amount on Back
// without asking, where New Transaction, Edit and the file editor ask first. The
// screen needs the native runtime, so the wiring is checked on source; the
// guard itself is covered by use-unsaved-changes-guard.test, and Add Budget's
// whole draft by add-budget-screen/__tests__/unsaved-guard.test.
const read = (...parts: string[]) =>
  fs
    .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
    .replace(/\s+/g, "");

describe("Back from a dirty short form", () => {
  it("asks before Open Account drops a typed name", () => {
    const screen = read("open-account-screen", "open-account-screen.tsx");
    // The type, currency and date count too (w21/810). The type is the first
    // part of the name (typed-spaces.test.ts compares the names).
    expect(
      screen.includes(
        "useUnsavedChangesGuard(!saved&&isDraftDirty({account,currency,date:getFormatDate(date)},{account:composeAccountName(ledgerRootName(seed.rootPrefix,roots),seed.subPath,),currency:defaultCurrency.current,date:initialDate.current,},),savedOutRef,loading,);",
      ),
    ).toBe(true);
    expect(
      screen.includes(
        'defaultCurrency.current=currencies[0]??"";setCurrency(defaultCurrency.current);',
      ),
    ).toBe(true);
    expect(screen.includes("savedOutRef.current=true;setSaved(true);")).toBe(
      true,
    );
  });
});

// w21/810: switching only the type to Liabilities and tapping Back left
// without asking.
describe("Open Account's draft", () => {
  const { isDraftDirty } = require("../../../common/draft-dirty");
  const initial = {
    account: "Assets",
    currency: "USD",
    date: "2026-10-23",
  };

  it("is changed by the type, currency or date alone", () => {
    for (const change of [
      { account: "Liabilities" },
      { currency: "EUR" },
      { date: "2026-10-01" },
      { account: "Assets:Bank" },
    ]) {
      expect([
        change,
        isDraftDirty({ ...initial, ...change }, initial),
      ]).toEqual([change, true]);
    }
  });

  it("is unchanged as it started", () => {
    expect(isDraftDirty({ ...initial }, initial)).toBe(false);
  });
});
