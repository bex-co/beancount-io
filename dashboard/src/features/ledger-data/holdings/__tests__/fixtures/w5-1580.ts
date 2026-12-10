/**
 * The w5/1580 ledger as the ledger engine answers the Holdings statement and
 * its price read (`holdings-statement.ts`) through GraphQL `queryShell`:
 *
 * ```beancount
 * 2026-10-01 * "shares"
 *   Assets:Shares     10.5000 QASHR {20.0000 USD}
 *   Equity:Opening   -210.00 USD
 * 2026-10-01 * "token"
 *   Assets:Eth        1.234567890123456789 QAETHX
 *   Equity:Opening   -1.234567890123456789 QAETHX
 * 2026-11-01 price QASHR 24.1234 USD
 * 2026-11-01 price QAETHX 3456.78 USD
 * 2026-11-01 price JPY 0.0066667 USD
 * ```
 *
 * `bea report holdings` prints the shares at 210.00 USD book and 253.30 USD
 * market value.
 */
export const LOTS_1580 = {
  headers: [
    "account",
    "units",
    "cost",
    "book_value",
    "acquisition_date",
    "unit_places",
    "currency",
    "cost_currency",
  ],
  rows: [
    [
      "Assets:Eth",
      { QAETHX: "1.234567890123456788" },
      "",
      { QAETHX: "1.234567890123456788" },
      "",
      18,
      "QAETHX",
      "",
    ],
    [
      "Assets:Shares",
      { QASHR: "10.5000" },
      "20.0000",
      { USD: "210.00000000" },
      "2026-10-01",
      4,
      "QASHR",
      "USD",
    ],
  ],
};

export const PRICES_1580 = {
  headers: ["date", "currency", "rate", "quote"],
  rows: [
    ["2026-11-01", "QASHR", "24.1234", "USD"],
    ["2026-11-01", "QAETHX", "3456.78", "USD"],
    ["2026-11-01", "JPY", "0.0066667", "USD"],
  ],
};
