import fs from "fs";
import path from "path";
import { createTabFocusGate } from "../tab-focus-gate";

// w21/837: Home and Transactions kept the old data after an outside change
// while a first-visited Accounts tab showed the new.
describe("createTabFocusGate", () => {
  it("lets one return through per interval, whichever tab it is", () => {
    let clock = 1_000;
    const due = createTabFocusGate(() => clock, 30_000);
    expect(due()).toBe(true);
    clock += 5_000;
    expect(due()).toBe(false);
    clock += 25_000;
    expect(due()).toBe(true);
  });

  // w23-routine/400: a save reads the ledger back and pops its form onto the
  // tab, whose focus refresh then sent every read a second time.
  it("counts a refresh made elsewhere, such as a save's read-back", () => {
    let clock = 1_000;
    let elsewhere = Number.NEGATIVE_INFINITY;
    const due = createTabFocusGate(
      () => clock,
      30_000,
      () => elsewhere,
    );
    elsewhere = clock;
    clock += 50;
    expect(due()).toBe(false);
    clock += 29_000;
    expect(due()).toBe(false);
    // An outside change still shows on a return once the interval is up.
    clock += 1_000;
    expect(due()).toBe(true);
    clock += 5_000;
    expect(due()).toBe(false);
  });
});

describe("the shared tab gate", () => {
  it("counts the ledger's read-back after a write", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "tab-focus-gate.ts"), "utf8")
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "exportconsttabFocusRefreshDue=createTabFocusGate(Date.now,30_000,lastLedgerReadBackAt,);",
      ),
    ).toBe(true);
  });
});

describe("the lazy tab screen", () => {
  const source = fs
    .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
    .replace(/\s+/g, "");

  it("refreshes a visited tab on focus, not the first visit", () => {
    expect(source.includes("if(hadFocus.current&&tabFocusRefreshDue()){")).toBe(
      true,
    );
    expect(source.includes("hadFocus.current=true;")).toBe(true);
    expect(source.includes("refreshOnForeground(client,")).toBe(true);
  });
});
