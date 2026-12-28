import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { useWriteOutcome } from "../use-write-outcome";

type Row = { message: string; lineno?: number; hint?: string | null };
const state = vi.hoisted(() => ({
  before: [] as Row[],
  after: [] as Row[],
  navigate: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: { getLedgerErrors: state.before },
    refetch: state.refetch,
  }),
}));
vi.mock("@tanstack/react-router", () => ({
  useRouter: () => ({ navigate: state.navigate }),
}));
vi.mock("sonner", () => ({
  toast: { warning: vi.fn(), success: vi.fn(), dismiss: vi.fn() },
}));

const DUPLICATE_OPEN =
  "Account Assets:Cash is already open (opened on 2026-01-01)";

async function writeAndReport(ledgerId = "alice/books") {
  const { result } = renderHook(() => useWriteOutcome(ledgerId));
  const before = result.current.snapshot();
  let leftErrors = false;
  await act(async () => {
    leftErrors = await result.current.report(before);
  });
  return leftErrors;
}

describe("useWriteOutcome (w3-routine/640)", () => {
  beforeEach(() => {
    vi.mocked(toast.warning).mockClear();
    vi.mocked(toast.dismiss).mockClear();
    state.navigate.mockClear();
    state.before = [];
    state.after = [];
    state.refetch.mockReset().mockImplementation(async () => ({
      data: { getLedgerErrors: state.after },
    }));
  });

  afterEach(() => {
    for (const [, options] of vi.mocked(toast.warning).mock.calls) {
      if (options?.id !== undefined) {
        options.onDismiss?.({ id: options.id });
      }
    }
  });

  it("warns with the first error the write introduced and links to Errors", async () => {
    state.before = [];
    state.after = [{ message: DUPLICATE_OPEN, lineno: 92 }];

    expect(await writeAndReport()).toBe(true);
    expect(toast.warning).toHaveBeenCalledTimes(1);
    const [message, options] = vi.mocked(toast.warning).mock.calls[0]!;
    expect(message).toContain(DUPLICATE_OPEN);
    (options as { action: { onClick: () => void } }).action.onClick();
    expect(state.navigate).toHaveBeenCalledWith({
      to: "/ledger/$ledgerOwner/$ledgerName/errors",
      params: { ledgerOwner: "alice", ledgerName: "books" },
    });
  });

  // w5/1380: the ledger's fix rides with the warning, as Errors shows it.
  it("gives the first new error's hint as the warning's description", async () => {
    const hint = 'Did you mean "beancount.plugins.auto_accounts"?';
    state.after = [
      {
        message:
          'Unknown plugin "beancount.plugins.auto_acounts": Beancount.io can\'t run this plugin',
        hint,
      },
      { message: DUPLICATE_OPEN, hint: "Remove the second open." },
    ];

    expect(await writeAndReport()).toBe(true);
    const [message, options] = vi.mocked(toast.warning).mock.calls[0]!;
    expect(message).toContain("auto_acounts");
    expect(message).not.toContain(hint);
    expect(options?.description).toBe(hint);
  });

  it("gives no description to an error without a hint", async () => {
    state.after = [{ message: DUPLICATE_OPEN, hint: null }];

    expect(await writeAndReport()).toBe(true);
    expect(vi.mocked(toast.warning).mock.calls[0]![1]?.description).toBeFalsy();
  });

  it("stays quiet when the write added nothing, even if lines moved", async () => {
    state.before = [{ message: "Old problem", lineno: 10 }];
    state.after = [{ message: "Old problem", lineno: 14 }];

    expect(await writeAndReport()).toBe(false);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("counts a second copy of an existing error as new", async () => {
    state.before = [{ message: "Same text" }];
    state.after = [{ message: "Same text" }, { message: "Same text" }];

    expect(await writeAndReport()).toBe(true);
  });

  it("does not guess when the errors before the write were unknown", async () => {
    const { result } = renderHook(() => useWriteOutcome("alice/books"));
    state.after = [{ message: DUPLICATE_OPEN }];
    let leftErrors = true;
    await act(async () => {
      leftErrors = await result.current.report(null);
    });
    expect(leftErrors).toBe(false);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("clears the prior warning after a fixing write through another hook", async () => {
    state.after = [{ message: DUPLICATE_OPEN }];
    await writeAndReport();
    const id = vi.mocked(toast.warning).mock.lastCall?.[1]?.id;

    state.before = state.after;
    state.after = [];
    expect(await writeAndReport("alice/other")).toBe(false);
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(await writeAndReport()).toBe(false);
    expect(toast.dismiss).toHaveBeenCalledWith(id);
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("preserves the warning while its error survives the next write", async () => {
    state.after = [{ message: DUPLICATE_OPEN, lineno: 92 }];
    await writeAndReport();
    state.before = state.after;
    state.after = [{ message: DUPLICATE_OPEN, lineno: 96 }];

    expect(await writeAndReport()).toBe(false);
    expect(toast.dismiss).not.toHaveBeenCalled();
    expect(toast.warning).toHaveBeenCalledTimes(1);
  });

  it("uses one warning slot per ledger and can warn again after dismissal", async () => {
    state.after = [{ message: DUPLICATE_OPEN }];
    expect(await writeAndReport()).toBe(true);
    const first = vi.mocked(toast.warning).mock.lastCall?.[1];
    expect(first?.id).toBeTruthy();

    state.before = state.after;
    state.after = [...state.before, { message: "Another error" }];
    expect(await writeAndReport()).toBe(true);
    const second = vi.mocked(toast.warning).mock.lastCall?.[1];
    expect(second?.id).toBe(first?.id);
    second?.onDismiss?.({ id: second.id! });

    state.before = [];
    state.after = [{ message: DUPLICATE_OPEN }];
    expect(await writeAndReport()).toBe(true);
    expect(vi.mocked(toast.warning).mock.lastCall?.[1]?.id).toBe(first?.id);
    expect(toast.warning).toHaveBeenCalledTimes(3);
  });

  describe("an error whose message quotes a figure (w5/1291)", () => {
    const failedBalance = (
      got: string,
      { account = "Assets:Qa:Checking", expected = "60.00" } = {},
    ) =>
      `Balance failed for ${account}: expected ${expected} USD, got ${got} USD`;

    it.each([
      ["a failed balance", failedBalance("100.00"), failedBalance("75.00")],
      [
        "an explicit tolerance",
        "Balance exceeds explicit tolerance for Assets:Tol: expected 100 USD ~ 0.01, got 0 USD (100 too little)",
        "Balance exceeds explicit tolerance for Assets:Tol: expected 100 USD ~ 0.01, got -5.00 USD (105.00 too little)",
      ],
    ])(
      "does not blame a write that moves %s's reached figure",
      async (_, before, after) => {
        state.before = [{ message: before, lineno: 101 }];
        state.after = [{ message: after, lineno: 101 }];

        expect(await writeAndReport()).toBe(false);
        expect(toast.warning).not.toHaveBeenCalled();
      },
    );

    it("warns about an assertion that starts failing", async () => {
      state.after = [{ message: failedBalance("100.00") }];

      expect(await writeAndReport()).toBe(true);
      expect(vi.mocked(toast.warning).mock.lastCall?.[0]).toContain(
        failedBalance("100.00"),
      );
    });

    it("warns with the full message of a second failing copy", async () => {
      state.before = [{ message: failedBalance("100.00"), lineno: 101 }];
      state.after = [
        { message: failedBalance("75.00"), lineno: 101 },
        { message: failedBalance("80.00"), lineno: 120 },
      ];

      expect(await writeAndReport()).toBe(true);
      expect(toast.warning).toHaveBeenCalledTimes(1);
      expect(vi.mocked(toast.warning).mock.lastCall?.[0]).toContain(
        failedBalance("80.00"),
      );
    });

    it.each([
      ["expected amount", failedBalance("100.00", { expected: "61.00" })],
      ["account", failedBalance("100.00", { account: "Assets:Qa:Other" })],
    ])("warns when a failed balance's %s changes", async (_, after) => {
      state.before = [{ message: failedBalance("100.00") }];
      state.after = [{ message: after }];

      expect(await writeAndReport()).toBe(true);
    });

    // backend-v2's rows in `__tests__/matching-messages.ts`, one or two per
    // rule its `withoutEntryTag` applies.
    it.each([
      {
        rule: "an entry's date and narration",
        before:
          'interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (2026-08-30, "Groceries")',
        after:
          'interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (2026-09-02, "Groceries edited")',
        matches: true,
      },
      {
        rule: "an entry tag does not hide another account",
        before:
          'interpolation failed: cannot infer currency for posting to account Expenses:QaInterp (2026-08-30, "Groceries")',
        after:
          'interpolation failed: cannot infer currency for posting to account Expenses:Other (2026-08-30, "Groceries")',
        matches: false,
      },
      {
        rule: "a drained close's accumulated figure",
        before:
          "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 49.75 USD (49.75 too much)",
        after:
          "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 29.75 USD (29.75 too much)",
        matches: true,
      },
      {
        rule: "a drained close on another account",
        before:
          "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 49.75 USD (49.75 too much)",
        after:
          "Balance failed for 'Assets:Bank': expected 0 USD != accumulated 29.75 USD (29.75 too much)",
        matches: false,
      },
      {
        rule: "a short reduction's available units",
        before:
          'Not enough units in Assets:Broker: requested 10, available 5; not enough to reduce (2026-03-01, "Sell")',
        after:
          'Not enough units in Assets:Broker: requested 10, available 7; not enough to reduce (2026-03-01, "Sell")',
        matches: true,
      },
      {
        rule: "a short reduction's requested units",
        before:
          'Not enough units in Assets:Broker: requested 10, available 5; not enough to reduce (2026-03-01, "Sell")',
        after:
          'Not enough units in Assets:Broker: requested 12, available 7; not enough to reduce (2026-03-01, "Sell")',
        matches: false,
      },
      {
        rule: "an inventory's available units",
        before: "Insufficient units of HOOL: requested 10, available 5",
        after: "Insufficient units of HOOL: requested 10, available 7",
        matches: true,
      },
      {
        rule: "how many lots an ambiguous match found",
        before:
          'Ambiguous lot match for HOOL: 2 lots match in Assets:Strict (2026-03-01, "Sell")',
        after:
          'Ambiguous lot match for HOOL: 3 lots match in Assets:Strict (2026-03-01, "Sell")',
        matches: true,
      },
      {
        rule: "an ambiguous match on another account",
        before:
          'Ambiguous lot match for HOOL: 2 lots match in Assets:Strict (2026-03-01, "Sell")',
        after:
          'Ambiguous lot match for HOOL: 2 lots match in Assets:Other (2026-03-01, "Sell")',
        matches: false,
      },
      {
        rule: "how many lots an inventory match found",
        before: "Ambiguous match: 2 lots match for HOOL",
        after: "Ambiguous match: 3 lots match for HOOL",
        matches: true,
      },
      {
        rule: "the average cost a sale is compared with",
        before:
          "Cost basis on reducing posting is too far from the average cost (20 vs. 10)",
        after:
          "Cost basis on reducing posting is too far from the average cost (20 vs. 11)",
        matches: true,
      },
      {
        rule: "a sale at another cost than the average",
        before:
          "Cost basis on reducing posting is too far from the average cost (20 vs. 10)",
        after:
          "Cost basis on reducing posting is too far from the average cost (21 vs. 11)",
        matches: false,
      },
      {
        rule: "a long or a negative average cost",
        before:
          "Cost basis on reducing posting is too far from the average cost (-20.123456789 vs. -10)",
        after:
          "Cost basis on reducing posting is too far from the average cost (-20.123456789 vs. 10.66857142857142857142857143)",
        matches: true,
      },
      {
        rule: "what an AVERAGE pool costs per unit",
        before:
          'Assets:Broker: AVERAGE pool of ACME costs 10 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
        after:
          'Assets:Broker: AVERAGE pool of ACME costs 11 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
        matches: true,
      },
      {
        rule: "a sale at another cost than its AVERAGE pool",
        before:
          'Assets:Broker: AVERAGE pool of ACME costs 10 USD per unit, not the 20 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
        after:
          'Assets:Broker: AVERAGE pool of ACME costs 11 USD per unit, not the 21 USD the cost spec states; write the pool\'s cost or leave the spec empty (2026-05-01, "Sell")',
        matches: false,
      },
      {
        rule: "what units of an AVERAGE pool cost in all",
        before:
          "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 30.00 USD at the pool's average, not the total 2000.50 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
        after:
          "Assets:Broker: AVERAGE pool of ACME: the reduced units cost 33.65 USD at the pool's average, not the total 2000.50 USD the cost spec states; write the pool's cost or leave the spec empty (2026-05-01, \"Sell\")",
        matches: true,
      },
      {
        rule: "what a {*} merge costs per unit",
        before:
          'Assets:Broker: {*} merge of ACME: the merged pool costs 10 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
        after:
          'Assets:Broker: {*} merge of ACME: the merged pool costs 11 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
        matches: true,
      },
      {
        rule: "a {*} merge at another cost",
        before:
          'Assets:Broker: {*} merge of ACME: the merged pool costs 10 USD per unit, not the 20 USD the cost spec states (2026-05-01, "Sell")',
        after:
          'Assets:Broker: {*} merge of ACME: the merged pool costs 11 USD per unit, not the 21 USD the cost spec states (2026-05-01, "Sell")',
        matches: false,
      },
      {
        rule: "what units of a {*} merge cost in all",
        before:
          'Assets:Broker: {*} merge of ACME: the reduced units cost 50 USD at the merged pool\'s price, not the total 100 USD the cost spec states (2026-05-01, "Sell")',
        after:
          'Assets:Broker: {*} merge of ACME: the reduced units cost 55 USD at the merged pool\'s price, not the total 100 USD the cost spec states (2026-05-01, "Sell")',
        matches: true,
      },
      {
        rule: "the proceeds a sale's lots leave",
        before:
          "Invalid price vs. proceeds/gains: (75 USD) vs. (40 USD); difference: (35 USD)",
        after:
          "Invalid price vs. proceeds/gains: (75 USD) vs. (46 USD); difference: (29 USD)",
        matches: true,
      },
      {
        rule: "the proceeds of a sale at another price",
        before:
          "Invalid price vs. proceeds/gains: (75 USD) vs. (40 USD); difference: (35 USD)",
        after:
          "Invalid price vs. proceeds/gains: (80 USD) vs. (46 USD); difference: (34 USD)",
        matches: false,
      },
      {
        rule: "a cost that follows the lot sold",
        before:
          'interpolation failed: inferred cost for USD posting is negative (-12 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
        after:
          'interpolation failed: inferred cost for USD posting is negative (-10.8 per unit); a lot cannot be acquired at a negative cost (2026-05-01, "Sell")',
        matches: true,
      },
      {
        rule: "a price that follows the lot sold",
        before:
          'interpolation failed: the price of the Income:Gains posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
        after:
          'interpolation failed: the price of the Income:Gains posting would have to be -10.8 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
        matches: true,
      },
      {
        rule: "a price that follows the lot sold, on another account",
        before:
          'interpolation failed: the price of the Income:Gains posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
        after:
          'interpolation failed: the price of the Income:Other posting would have to be -12 USD to balance this transaction, and a negative price is not meaningful; check the signs of the other postings (2026-05-01, "Sell")',
        matches: false,
      },
      {
        rule: "how many expired contracts remain open",
        before:
          "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Options",
        after:
          "AAPL260619P00150000 expired 2026-06-19 but -5 contract(s) remain open in Assets:Options",
        matches: true,
      },
      {
        rule: "expired contracts in another account",
        before:
          "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Options",
        after:
          "AAPL260619P00150000 expired 2026-06-19 but -2 contract(s) remain open in Assets:Other",
        matches: false,
      },
      {
        rule: "the basis an assigned option's premium gives",
        before:
          "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14700.00 USD (strike 150 × 100 − premium 300.00)",
        after:
          "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14690.00 USD (strike 150 × 100 − premium 310.00)",
        matches: true,
      },
      {
        rule: "an assignment at another basis",
        before:
          "AAPL260619P00150000 assignment: AAPL basis 15000.00 USD, expected 14700.00 USD (strike 150 × 100 − premium 300.00)",
        after:
          "AAPL260619P00150000 assignment: AAPL basis 14900.00 USD, expected 14690.00 USD (strike 150 × 100 − premium 310.00)",
        matches: false,
      },
      {
        rule: "the basis an assigned purchase lacks",
        before:
          "AAPL260619P00150000 assignment: AAPL purchase has no cost; expected basis 14700.00 USD",
        after:
          "AAPL260619P00150000 assignment: AAPL purchase has no cost; expected basis 14690.00 USD",
        matches: true,
      },
      {
        rule: "the cost an assigned option closes at",
        before:
          "AAPL260619P00150000 assignment: option leg priced at 0.00 USD, not its cost 300.00 USD; close it at cost and fold the premium into the AAPL leg",
        after:
          "AAPL260619P00150000 assignment: option leg priced at 0.00 USD, not its cost 310.00 USD; close it at cost and fold the premium into the AAPL leg",
        matches: true,
      },
      {
        rule: "the account an undeclared currency names",
        before:
          "Missing Commodity directive for 'USD' in 'Assets:US:BofA:Checking'",
        after:
          "Missing Commodity directive for 'USD' in 'Assets:US:Ally:Savings'",
        matches: true,
      },
      {
        rule: "another undeclared currency",
        before: "Missing Commodity directive for 'USD' in 'Assets:Bank'",
        after: "Missing Commodity directive for 'GBP' in 'Assets:Bank'",
        matches: false,
      },
      {
        rule: "onecommodity's currency order",
        before: "More than one currency in account 'Expenses:Travel': USD,EUR",
        after: "More than one currency in account 'Expenses:Travel': EUR,USD",
        matches: true,
      },
      {
        rule: "onecommodity's third currency",
        before: "More than one currency in account 'Expenses:Travel': USD,EUR",
        after:
          "More than one currency in account 'Expenses:Travel': USD,EUR,GBP",
        matches: false,
      },
      {
        rule: "the inventory a pad at cost quotes",
        before:
          "Attempt to pad an entry with cost for balance: (5 QAPADC {10 USD, 2026-11-02})",
        after:
          "Attempt to pad an entry with cost for balance: (4 QAPADC {10 USD, 2026-11-02})",
        matches: true,
      },
      {
        rule: "the balance an unmatched posting at cost quotes",
        before:
          'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02})',
        after:
          'No position matches "1 QAV {10 USD}" against balance (-2 QAV, 6 QAV {30 USD, 2026-11-02}, 2 QAV {31 USD, 2026-11-01})',
        matches: true,
      },
      {
        rule: "another unmatched posting at cost",
        before: 'No position matches "1 QAV {10 USD}" against balance (-2 QAV)',
        after: 'No position matches "2 QAV {10 USD}" against balance (-2 QAV)',
        matches: false,
      },
      {
        rule: "the lots a FIFO reduction at cost quotes",
        before:
          'Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
        after:
          'Not enough lots to reduce "1 QAV {30 USD}": 2 QAV {30 USD, 2026-11-01}, 6 QAV {30 USD, 2026-11-02}',
        matches: true,
      },
      {
        rule: "another FIFO reduction at cost",
        before:
          'Not enough lots to reduce "1 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
        after:
          'Not enough lots to reduce "2 QAV {30 USD}": 6 QAV {30 USD, 2026-11-02}',
        matches: false,
      },
      {
        rule: "the lots an ambiguous STRICT match at cost quotes",
        before: 'Ambiguous matches for "1 QAV {}": 6 QAV {30 USD, 2026-11-02}',
        after:
          'Ambiguous matches for "1 QAV {}": 6 QAV {30 USD, 2026-11-02}, 1 QAV {40 USD, 2026-11-02}',
        matches: true,
      },
      {
        rule: "why a managed price include has no prices (w31-routine/670)",
        before:
          'include "https://beancount.io/prices/VTI": managed price source is unavailable; no validated price feed could be fetched yet: fetch failed (http): HTTP 503',
        after:
          'include "https://beancount.io/prices/VTI": no such price pair; did you mean https://beancount.io/prices/VTI-USD? Choose one at https://beancount.io/live-prices',
        matches: true,
      },
      {
        rule: "another managed price include",
        before:
          'include "https://beancount.io/prices/VTI": no such price pair; choose one at https://beancount.io/live-prices',
        after:
          'include "https://beancount.io/prices/ITOT": no such price pair; choose one at https://beancount.io/live-prices',
        matches: false,
      },
    ])("$rule (same error: $matches)", async (row) => {
      state.before = [{ message: row.before }];
      state.after = [{ message: row.after }];

      expect(await writeAndReport()).toBe(!row.matches);
    });

    it.each(["20", "25"])(
      "warns about a second sale at a wrong cost, %s (w23-routine/546)",
      async (cost) => {
        const sale = (at: string, average: string) =>
          `Cost basis on reducing posting is too far from the average cost (${at} vs. ${average})`;
        state.before = [{ message: sale("20", "10") }];
        state.after = [
          { message: sale("20", "11") },
          { message: sale(cost, "11") },
        ];

        expect(await writeAndReport()).toBe(true);
        expect(toast.warning).toHaveBeenCalledTimes(1);
        expect(vi.mocked(toast.warning).mock.lastCall?.[0]).toContain(
          sale(cost, "11"),
        );
      },
    );

    it("keeps the warning while a write only moves its error's figure", async () => {
      state.after = [{ message: failedBalance("100.00") }];
      expect(await writeAndReport()).toBe(true);
      const id = vi.mocked(toast.warning).mock.lastCall?.[1]?.id;

      state.before = state.after;
      state.after = [{ message: failedBalance("75.00") }];
      expect(await writeAndReport()).toBe(false);
      expect(toast.dismiss).not.toHaveBeenCalled();

      state.before = state.after;
      state.after = [];
      expect(await writeAndReport()).toBe(false);
      expect(toast.dismiss).toHaveBeenCalledWith(id);
      expect(toast.warning).toHaveBeenCalledTimes(1);
    });
  });

  describe("a transaction refused for another reason (w23-routine/547)", () => {
    const NO_LOTS =
      'interpolation failed: multiple postings missing amounts or with unresolved cost specs for currency USD (2 unknowns) (2024-05-01, "sell")';
    const short = (narration = "sell", requested = 5) =>
      `Not enough units in Assets:Broker: requested ${requested}, available 3; not enough to reduce (2024-05-01, "${narration}")`;
    const AMBIGUOUS =
      'Ambiguous lot match for ACME: 2 lots match in Assets:Broker (2024-05-01, "sell")';

    it.each([
      [NO_LOTS, short()],
      [short(), AMBIGUOUS],
      [AMBIGUOUS, NO_LOTS],
    ])("stays quiet about a sale already refused: %s", async (was, is) => {
      state.before = [{ message: was }];
      state.after = [{ message: is }];

      expect(await writeAndReport()).toBe(false);
      expect(toast.warning).not.toHaveBeenCalled();
    });

    it("tells two entries of a day apart by what each requests", async () => {
      state.before = [{ message: short("sell", 7) }, { message: NO_LOTS }];
      state.after = [{ message: short() }, { message: short("sell", 7) }];

      expect(await writeAndReport()).toBe(false);
    });

    it.each([
      ["a sale that was fine", [], [short()], short()],
      ["one more than before", [short()], [NO_LOTS, AMBIGUOUS], AMBIGUOUS],
      [
        "an error that names no entry",
        ["Account Assets:Fee was never opened"],
        ["Transaction does not balance: residual -10 USD"],
        "Transaction does not balance: residual -10 USD",
      ],
      ["another entry", [NO_LOTS], [short("other")], short("other")],
      ["a second one", [short()], [AMBIGUOUS, short()], AMBIGUOUS],
      [
        "the sale the write broke, not the known one",
        [short()],
        [AMBIGUOUS, short("other")],
        short("other"),
      ],
      [
        "an error of another sort",
        [short()],
        ["Transaction does not balance: residual -10 USD"],
        "Transaction does not balance: residual -10 USD",
      ],
    ])("warns about %s", async (_, before, after, named) => {
      state.before = before.map((message) => ({ message }));
      state.after = after.map((message) => ({ message }));

      expect(await writeAndReport()).toBe(true);
      expect(vi.mocked(toast.warning).mock.lastCall?.[0]).toContain(named);
    });

    it("keeps its warning until the sale is booked", async () => {
      state.after = [{ message: short() }];
      expect(await writeAndReport()).toBe(true);
      const id = vi.mocked(toast.warning).mock.lastCall?.[1]?.id;

      state.before = state.after;
      state.after = [{ message: AMBIGUOUS }];
      expect(await writeAndReport()).toBe(false);
      expect(toast.dismiss).not.toHaveBeenCalled();

      state.before = state.after;
      state.after = [];
      expect(await writeAndReport()).toBe(false);
      expect(toast.dismiss).toHaveBeenCalledWith(id);
    });
  });

  it("does not warn about a slow read superseded by a fixing write", async () => {
    const { result } = renderHook(() => useWriteOutcome("alice/books"));
    let finishFirstRead: (value: unknown) => void = () => {};
    state.refetch.mockImplementationOnce(
      () => new Promise((resolve) => (finishFirstRead = resolve)),
    );

    await act(async () => {
      const first = result.current.report([]);
      expect(await result.current.report([{ message: DUPLICATE_OPEN }])).toBe(
        false,
      );
      finishFirstRead({
        data: { getLedgerErrors: [{ message: DUPLICATE_OPEN }] },
      });
      expect(await first).toBe(false);
    });
    expect(toast.warning).not.toHaveBeenCalled();
  });
});
