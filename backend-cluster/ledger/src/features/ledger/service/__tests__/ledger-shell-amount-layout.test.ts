import type { QueryResult } from "@rustledger/wasm";
import { queryResultToText } from "../ledger-shell-mappers";

/**
 * w31-routine/658: the text table centred a header's odd space on the right,
 * where stock beanquery 0.2's `str.center` puts it on the left when the width
 * is odd too, and it left-aligned Amount, Position and Inventory cells as
 * written. Stock lays those out on the decimal point (beancount's
 * `DisplayContext.build(Align.DOT)`): a sign column kept even when nothing is
 * negative, the widest integer part and fraction, then the currency padded to
 * the column's widest. Each expected text is stock `bean-query` output for
 * the same query on a ledger with these cells: an opening balance, a salary,
 * a coffee, the rent, a cash withdrawal and two HOOL lots, every USD amount
 * written with two decimals.
 */
function textResult(columns: string[], rows: unknown[][]): QueryResult {
  return { columns, rows, errors: [] } as unknown as QueryResult;
}

const amount = (number: string, currency = "USD") => ({ number, currency });
const inventory = (number: string, currency = "USD") => ({
  positions: [{ units: amount(number, currency) }],
});

describe("amount columns laid out as stock lays them out", () => {
  it("lines amounts of two currencies up on the decimal point, and centres an odd header as str.center does", () => {
    // SELECT date, units(position) AS u, number
    const postings: [string, string, string][] = [
      ["2024-01-01", "13200.00", "USD"],
      ["2024-01-01", "-13200.00", "USD"],
      ["2024-01-05", "8000.00", "USD"],
      ["2024-01-05", "-8000.00", "USD"],
      ["2024-01-10", "4.50", "USD"],
      ["2024-01-10", "-4.50", "USD"],
      ["2024-01-11", "1200.00", "USD"],
      ["2024-01-11", "-1200.00", "USD"],
      ["2024-01-12", "60.00", "USD"],
      ["2024-01-12", "-60.00", "USD"],
      ["2024-01-13", "10.0", "HOOL"],
      ["2024-01-13", "-5002.50", "USD"],
      ["2024-01-14", "2.5", "HOOL"],
      ["2024-01-14", "-1280.00", "USD"],
    ];
    expect(
      queryResultToText(
        textResult(
          ["date", "u", "number"],
          postings.map(([date, number, currency]) => [
            date,
            amount(number, currency),
            number,
          ]),
        ),
      ),
    ).toBe(
      "   date           u           number \n" +
        "----------  --------------  ---------\n" +
        "2024-01-01   13200.00 USD    13200.00\n" +
        "2024-01-01  -13200.00 USD   -13200.00\n" +
        "2024-01-05    8000.00 USD     8000.00\n" +
        "2024-01-05   -8000.00 USD    -8000.00\n" +
        "2024-01-10       4.50 USD        4.50\n" +
        "2024-01-10      -4.50 USD       -4.50\n" +
        "2024-01-11    1200.00 USD     1200.00\n" +
        "2024-01-11   -1200.00 USD    -1200.00\n" +
        "2024-01-12      60.00 USD       60.00\n" +
        "2024-01-12     -60.00 USD      -60.00\n" +
        "2024-01-13      10.0  HOOL      10.0 \n" +
        "2024-01-13   -5002.50 USD    -5002.50\n" +
        "2024-01-14       2.5  HOOL       2.5 \n" +
        "2024-01-14   -1280.00 USD    -1280.00\n",
    );
  });

  it("keeps a column for the sign when no position is negative", () => {
    // SELECT date, position WHERE account ~ 'Coffee|Cash'
    expect(
      queryResultToText(
        textResult(
          ["date", "position"],
          [
            ["2024-01-10", { units: amount("4.50") }],
            ["2024-01-12", { units: amount("60.00") }],
          ],
        ),
      ),
    ).toBe(
      "   date      position \n" +
        "----------  ----------\n" +
        "2024-01-10    4.50 USD\n" +
        "2024-01-12   60.00 USD\n",
    );
  });

  it("lines up each account's sum(position)", () => {
    // SELECT account, sum(position) WHERE currency = 'USD' GROUP BY account
    const sums: [string, string][] = [
      ["Assets:Bank:Checking", "13657.50"],
      ["Assets:Cash", "60.00"],
      ["Equity:Opening-Balances", "-13200.00"],
      ["Expenses:Food:Coffee", "4.50"],
      ["Expenses:Housing:Rent", "1200.00"],
      ["Income:Salary", "-8000.00"],
      ["Liabilities:CreditCard:Visa", "-4.50"],
    ];
    expect(
      queryResultToText(
        textResult(
          ["account", "sum(position)"],
          sums.map(([account, number]) => [account, inventory(number)]),
        ),
      ),
    ).toBe(
      "          account            sum(position)\n" +
        "---------------------------  -------------\n" +
        "Assets:Bank:Checking          13657.50 USD\n" +
        "Assets:Cash                      60.00 USD\n" +
        "Equity:Opening-Balances      -13200.00 USD\n" +
        "Expenses:Food:Coffee              4.50 USD\n" +
        "Expenses:Housing:Rent          1200.00 USD\n" +
        "Income:Salary                 -8000.00 USD\n" +
        "Liabilities:CreditCard:Visa      -4.50 USD\n",
    );
  });

  it("lines up a running balance", () => {
    // SELECT date, balance WHERE account = 'Assets:Bank:Checking'
    const balances: [string, string][] = [
      ["2024-01-01", "13200.00"],
      ["2024-01-05", "21200.00"],
      ["2024-01-11", "20000.00"],
      ["2024-01-12", "19940.00"],
      ["2024-01-13", "14937.50"],
      ["2024-01-14", "13657.50"],
    ];
    expect(
      queryResultToText(
        textResult(
          ["date", "balance"],
          balances.map(([date, number]) => [date, inventory(number)]),
        ),
      ),
    ).toBe(
      "   date        balance   \n" +
        "----------  -------------\n" +
        "2024-01-01   13200.00 USD\n" +
        "2024-01-05   21200.00 USD\n" +
        "2024-01-11   20000.00 USD\n" +
        "2024-01-12   19940.00 USD\n" +
        "2024-01-13   14937.50 USD\n" +
        "2024-01-14   13657.50 USD\n",
    );
  });

  it("lines up a lot's units as stock does, and keeps its cost as Beancount writes it", () => {
    // SELECT date, account, position WHERE account ~ 'Broker|Cash'. Stock
    // prints the cost alone, `{ 500.25 USD}`; the lot's date is what tells
    // two lots at one cost apart (w23-routine/015).
    const lot = (number: string, cost: string, date: string) => ({
      units: amount(number, "HOOL"),
      cost: { ...amount(cost), date },
    });
    expect(
      queryResultToText(
        textResult(
          ["date", "account", "position"],
          [
            ["2024-01-12", "Assets:Cash", { units: amount("60.00") }],
            [
              "2024-01-13",
              "Assets:Broker",
              lot("10.0", "500.25", "2024-01-13"),
            ],
            ["2024-01-14", "Assets:Broker", lot("2.5", "512.00", "2024-01-14")],
          ],
        ),
      ),
    ).toBe(
      "   date        account                   position              \n" +
        "----------  -------------  ------------------------------------\n" +
        "2024-01-12  Assets:Cash     60.00 USD                          \n" +
        "2024-01-13  Assets:Broker   10.0  HOOL {500.25 USD, 2024-01-13}\n" +
        "2024-01-14  Assets:Broker    2.5  HOOL {512.00 USD, 2024-01-14}\n",
    );
  });

  it("right-aligns the amounts under a header wider than they are", () => {
    // Stock cuts the header to the values (`sum(position` over `1200.00
    // USD`); the full header stays (w23-routine/138), and the amounts keep
    // to the right, as a Decimal column's do.
    expect(
      queryResultToText(
        textResult(
          ["account", "sum(position)"],
          [
            ["Expenses:Food:Coffee", inventory("4.50")],
            ["Expenses:Housing:Rent", inventory("1200.00")],
          ],
        ),
      ),
    ).toBe(
      "       account         sum(position)\n" +
        "---------------------  -------------\n" +
        "Expenses:Food:Coffee        4.50 USD\n" +
        "Expenses:Housing:Rent    1200.00 USD\n",
    );
  });
});
