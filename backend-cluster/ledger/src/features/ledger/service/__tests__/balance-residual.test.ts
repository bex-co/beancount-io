import type { BeancountError } from "@rustledger/wasm";
import { toBeancountErrorsPublic } from "../ledger-data-mappers";
import { newLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import {
  failedBalanceDiffs,
  serializeDirective,
} from "@/foundation/rustledger/journal-serialize";

/**
 * w31-routine/422: the `reconcile-account` prompt says a failing assertion
 * shows in `validation.newErrors` with its residual, but the engine's words
 * carry both figures and no difference: an agent had to subtract them. Each
 * row is the engine's error for an assertion of the issue's fixture, beside
 * the line bean-check 3.2.3 prints for it; the error handed out ends with
 * stock's residual. The live check is `verify:rustledger`'s
 * `balance-residual.ts`.
 */
const engine = (code: string, message: string, line = 45): BeancountError => ({
  message,
  code,
  phase: "validate",
  hint: null,
  file: "main.bean",
  line,
  column: 1,
  end_line: null,
  end_column: null,
  severity: "error",
});

const ROWS: [what: string, code: string, engine: string, stock: string][] = [
  [
    "an account short of its statement",
    "E2001",
    "Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD",
    "Balance failed for 'Assets:Cash': expected 50.00 USD != accumulated 49.75 USD (0.25 too little)",
  ],
  [
    "an assertion at more places than the account holds",
    "E2001",
    "Balance failed for Assets:Wallet:Sub: expected 50.011 USD, got 50.00 USD",
    "Balance failed for 'Assets:Wallet:Sub': expected 50.011 USD != accumulated 50.00 USD (0.011 too little)",
  ],
  [
    "a parent whose child holds more",
    "E2001",
    "Balance failed for Assets:Wallet: expected 49.00 USD, got 50.00 USD",
    "Balance failed for 'Assets:Wallet': expected 49.00 USD != accumulated 50.00 USD (1.00 too much)",
  ],
  [
    "a whole number",
    "E2001",
    "Balance failed for Assets:Wallet:Sub: expected 8 CHF, got 7 CHF",
    "Balance failed for 'Assets:Wallet:Sub': expected 8 CHF != accumulated 7 CHF (1 too little)",
  ],
  [
    "a currency the account never held",
    "E2001",
    "Balance failed for Assets:Other: expected 1 JPY, got 0 JPY",
    "Balance failed for 'Assets:Other': expected 1 JPY != accumulated 0 JPY (1 too little)",
  ],
  [
    "an explicit tolerance, short",
    "E2002",
    "Balance exceeds explicit tolerance for Assets:Wallet: expected 100.2 EUR ~ 0.05, got 100.123 EUR (difference: 0.077)",
    "Balance failed for 'Assets:Wallet': expected 100.2 EUR != accumulated 100.123 EUR (0.077 too little)",
  ],
  [
    "an explicit tolerance, over",
    "E2002",
    "Balance exceeds explicit tolerance for Assets:Over: expected 99.995 USD ~ 0.001, got 100.00 USD (difference: 0.005)",
    "Balance failed for 'Assets:Over': expected 99.995 USD != accumulated 100.00 USD (0.005 too much)",
  ],
  [
    "a balance after a pad",
    "E2001",
    "Balance failed for Assets:Bank: expected 141.00 USD, got 140.005 USD",
    "Balance failed for 'Assets:Bank': expected 141.00 USD != accumulated 140.005 USD (0.995 too little)",
  ],
  [
    "a liability owing more than asserted",
    "E2001",
    "Balance failed for Liabilities:Card: expected -30 USD, got -30.10 USD",
    "Balance failed for 'Liabilities:Card': expected -30 USD != accumulated -30.10 USD (0.10 too little)",
  ],
];

const residual = (message: string) =>
  / \(([^()]+ too (?:much|little))\)$/.exec(message)?.[1];
const handedOut = (code: string, message: string) =>
  toBeancountErrorsPublic([engine(code, message)])[0]!.message;

describe("a failed balance assertion's residual (w31-routine/422)", () => {
  it.each(ROWS)("%s ends with stock's residual", (_, code, message, stock) => {
    const shown = handedOut(code, message);
    expect(residual(shown)).toBe(residual(stock));
    expect(shown).toBe(
      `${message.replace(/ \(difference: [^)]*\)$/, "")} (${residual(stock)})`,
    );
  });

  it("keeps a plugin's note on the line after it", () => {
    const note =
      "\n  note: directive was synthesized by a plugin (no source location in your files)";
    expect(
      handedOut(
        "E2001",
        `Balance failed for Assets:Cash: expected 0 USD, got 49.75 USD${note}`,
      ),
    ).toBe(
      `Balance failed for Assets:Cash: expected 0 USD, got 49.75 USD (49.75 too much)${note}`,
    );
  });

  it.each([
    [
      "check_drained's, in stock's words already",
      "E2001",
      "Balance failed for 'Assets:Cash': expected 0 USD != accumulated 49.75 USD (49.75 too much)",
    ],
    [
      "one that has its residual",
      "E2001",
      "Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD (0.25 too little)",
    ],
    [
      "two currencies",
      "E2001",
      "Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 EUR",
    ],
    [
      "another code",
      "E3001",
      "Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD",
    ],
  ])("leaves %s as it is", (_, code, message) => {
    expect(handedOut(code, message)).toBe(message);
  });

  it("leaves the journal's difference and the write gate's matching as they were", () => {
    const [, , message] = ROWS[0]!;
    const assertion = {
      type: "balance",
      date: "2026-09-01",
      account: "Assets:Cash",
      amount: { number: "50.00", currency: "USD" },
      meta: {},
    } as never;
    const diffs = failedBalanceDiffs([assertion], [engine("E2001", message)]);
    expect(serializeDirective(assertion, diffs)).toMatchObject({
      diff_amount: { number: "-0.25", currency: "USD" },
    });
    // An entry above the assertion fixed by part: the same assertion (w21/618).
    const before = toBeancountErrorsPublic([engine("E2001", message, 89)]);
    const after = toBeancountErrorsPublic([
      engine(
        "E2001",
        "Balance failed for Assets:Cash: expected 50.00 USD, got 49.95 USD",
        93,
      ),
    ]);
    expect(after[0]!.message).toMatch(/\(0\.05 too little\)$/);
    expect(newLedgerErrors(before, after)).toEqual([]);
  });
});
