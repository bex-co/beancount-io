import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { countsRefused, withBalanceVerdictsOf } from "../unbooked-checks";

/**
 * w31-routine/195: Beancount books before it pads and checks balances, and leaves out
 * the transactions it refused. The engine pads with every refused transaction
 * counted, and checks balances with the AVERAGE sales it booked counted.
 */
const pad = (account: string): DirectiveJson => ({
  type: "pad",
  date: "2026-01-06",
  account,
  source_account: "Equity:Opening",
});
const balance = (account: string): DirectiveJson => ({
  type: "balance",
  date: "2026-01-07",
  account,
  amount: { number: "500", currency: "USD" },
});
const sale = (cash: string): DirectiveJson => ({
  type: "transaction",
  date: "2026-01-05",
  flag: "*",
  narration: "sell",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:Broker", units: { number: "-3", currency: "QAV" } },
    { account: cash, units: { number: "100", currency: "USD" } },
  ],
});
const error = (code: string, line: number): BeancountError => ({
  message: code,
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
const none = new Set<DirectiveJson>();

describe("countsRefused", () => {
  it("holds for a refused posting to a padded account or one below it", () => {
    for (const cash of ["Assets:Cash", "Assets:Cash:Sub"]) {
      const refused = sale(cash);
      expect(
        countsRefused([pad("Assets:Cash"), refused], new Set([refused]), none),
      ).toBe(true);
    }
  });

  it("does not hold above or beside a pad, for its source, or with nothing refused", () => {
    for (const cash of ["Assets", "Assets:Cashbox", "Equity:Opening"]) {
      const refused = sale(cash);
      expect(
        countsRefused([pad("Assets:Cash"), refused], new Set([refused]), none),
      ).toBe(false);
    }
    expect(
      countsRefused([pad("Assets:Cash"), sale("Assets:Cash")], none, none),
    ).toBe(false);
  });

  it("holds under a balance only for a sale the engine booked", () => {
    const refused = sale("Assets:Cash:Sub");
    const directives = [balance("Assets:Cash"), refused];
    // The engine's own booking failures are already left out of its checks.
    expect(countsRefused(directives, new Set([refused]), none)).toBe(false);
    expect(
      countsRefused(directives, new Set([refused]), new Set([refused])),
    ).toBe(true);
    expect(
      countsRefused(
        [balance("Assets:Bank"), refused],
        new Set([refused]),
        new Set([refused]),
      ),
    ).toBe(false);
  });
});

describe("withBalanceVerdictsOf", () => {
  it("takes every balance verdict from the recheck, and nothing else", () => {
    const book = error("BOOK", 4);
    expect(
      withBalanceVerdictsOf(
        [book, error("E2001", 16), error("E2002", 17), error("E2003", 15)],
        [error("E2003", 9), error("E2001", 3), error("BOOK", 4)],
      ),
    ).toEqual([book, error("E2003", 9), error("E2001", 3)]);
    expect(withBalanceVerdictsOf([book, error("E2001", 16)], [])).toEqual([
      book,
    ]);
  });

  it("keeps a verdict both runs reach in its place", () => {
    const book = error("BOOK", 4);
    expect(
      withBalanceVerdictsOf(
        [error("E2001", 16), book, error("E2003", 15)],
        [error("E2003", 9), error("E2001", 16)],
      ),
    ).toEqual([error("E2001", 16), book, error("E2003", 9)]);
  });
});
