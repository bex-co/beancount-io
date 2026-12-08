import { describe, it, expect } from "vitest";
import {
  holdingsPricesStatement,
  holdingsStatement,
  holdingsStatementByAccount,
  holdingsStatementByCurrency,
  holdingsStatementByCostCurrency,
} from "../holdings-statement";

const STATEMENTS = {
  holdingsStatement,
  holdingsStatementByAccount,
  holdingsStatementByCurrency,
  holdingsStatementByCostCurrency,
};

/** The SELECT list of a statement, one item per line. */
const selected = (statement: string) =>
  /SELECT\s+([\s\S]*?)\s*WHERE/
    .exec(statement)![1]!
    .split(/,\n/)
    .map((item) => item.trim());

/**
 * A dashboard test cannot run BQL; these pin what each statement asks of the
 * engine. Run on the ledger engine over the w5/1231 ledger, they give the
 * rows `holdings-valuation.test.ts` values.
 */
describe("Holdings statements", () => {
  it.each(Object.entries(STATEMENTS))(
    "%s asks the engine for no price (w5/1231)",
    (_name, statement) => {
      // getprice and value read the prices the engine implies from {cost} and
      // @ postings: a later purchase priced an earlier lot.
      expect(statement).not.toMatch(/\bgetprice\s*\(/i);
      expect(statement).not.toMatch(/\bvalue\s*\(/i);
      expect(statement).not.toContain("market_value");
    },
  );

  it.each(Object.entries(STATEMENTS))(
    "%s selects units, book value and the currencies its valuation reads",
    (_name, statement) => {
      const items = selected(statement);
      expect(items).toContain("units(sum(position)) as units");
      expect(items.some((item) => item.endsWith("as book_value"))).toBe(true);
      expect(items.slice(-2)).toEqual(["currency", "cost_currency"]);
      expect(statement).toContain('WHERE account_sortkey(account) ~ "^[01]"');
    },
  );

  it("holdingsStatement keeps one row per lot, with its cost and date", () => {
    expect(selected(holdingsStatement)).toEqual([
      "account",
      "units(sum(position)) as units",
      "cost_number as cost",
      "cost(sum(position)) as book_value",
      "cost_date as acquisition_date",
      expect.stringMatching(/ as unit_places$/),
      expect.stringMatching(/ as cost_places$/),
      "currency",
      "cost_currency",
    ]);
    expect(holdingsStatement).toContain(
      "GROUP BY account, cost_date, currency, cost_currency, cost_number, account_sortkey(account)",
    );
    expect(holdingsStatement).toContain(
      "ORDER BY account_sortkey(account), currency, cost_date",
    );
  });

  it("holdingsStatementByAccount groups one commodity and cost currency per account", () => {
    expect(holdingsStatementByAccount).toContain(
      "GROUP BY account, cost_currency, account_sortkey(account), currency",
    );
    expect(selected(holdingsStatementByAccount)).not.toContain(
      "cost_number as cost",
    );
  });

  it("holdingsStatementByCurrency keeps its average cost", () => {
    expect(holdingsStatementByCurrency).toContain("as average_cost");
    expect(holdingsStatementByCurrency).toContain(
      "GROUP BY currency, cost_currency",
    );
  });

  it("holdingsStatementByCostCurrency reads each commodity of a cost currency, for the valuation to add up", () => {
    expect(holdingsStatementByCostCurrency).toContain(
      "GROUP BY cost_currency, currency",
    );
    expect(holdingsStatementByCostCurrency).toContain(
      "ORDER BY cost_currency, currency",
    );
    // sum(cost(position)) keeps mixed units as an Inventory; cost(sum(position))
    // collapses costless USD+VACHR rows into one Amount labeled with the first unit.
    expect(holdingsStatementByCostCurrency).toContain(
      "sum(cost(position)) as book_value",
    );
    expect(holdingsStatementByCostCurrency).not.toContain(
      "cost(sum(position)) as book_value",
    );
  });
});

describe("holdingsPricesStatement", () => {
  it("reads the price directives up to today, oldest first, with the quote currency beside a zero", () => {
    // The prices table lists directives only, never a price the engine
    // implies; the quote rides beside the number so a zero quote keeps it.
    expect(holdingsPricesStatement).toBe(
      "SELECT date, currency, number(amount) AS rate, currency(amount) AS quote FROM prices WHERE date <= today() ORDER BY date",
    );
  });
});
