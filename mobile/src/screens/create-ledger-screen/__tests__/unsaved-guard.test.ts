import fs from "fs";
import path from "path";
import { isCreateLedgerDraftDirty } from "../ledger-name";

// w23-routine/332: New ledger dropped a typed name or a pasted description on
// Back (or an edge swipe) without asking, where every other write form asks
// first. The screen needs the native runtime, so the wiring is checked on
// source; the guard itself is covered by use-unsaved-changes-guard.test, and a
// create leaving saved by creation-refresh.test.
const screen = fs
  .readFileSync(path.join(__dirname, "..", "create-ledger-screen.tsx"), "utf8")
  .replace(/\s+/g, "");

describe("Back from a changed New ledger", () => {
  it("asks before dropping the change", () => {
    expect(
      screen.includes(
        "useUnsavedChangesGuard(isCreateLedgerDraftDirty(watch(),start.current),leavingSaved,busy,);",
      ),
    ).toBe(true);
  });

  it("compares with the seeded name and prefilled currency, so an untouched form leaves without asking", () => {
    expect(
      screen.includes(
        'start.current.currency=prefilledCurrency;setValue("currency",prefilledCurrency);',
      ),
    ).toBe(true);
    expect(
      screen.includes(
        'start.current.name=generateDefaultLedgerName(existingNames);setValue("name",start.current.name);',
      ),
    ).toBe(true);
  });
});

describe("New ledger's draft", () => {
  const start = {
    name: "my-book",
    description: "",
    private: true,
    template: "STARTER",
    currency: "EUR",
  };

  it("is changed by any one field", () => {
    for (const change of [
      { name: "household" },
      { description: `${"a".repeat(2040)} QQ😀😀` },
      { private: false },
      { template: "SAMPLE" },
      // The server's default typed over a different prefill is still a change.
      { currency: "USD" },
    ]) {
      expect([
        change,
        isCreateLedgerDraftDirty({ ...start, ...change }, start),
      ]).toEqual([change, true]);
    }
  });

  it("is unchanged as it opened", () => {
    expect(isCreateLedgerDraftDirty({ ...start }, start)).toBe(false);
  });
});
