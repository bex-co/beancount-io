/**
 * The w5/1231 ledger as the ledger engine answers the Holdings statements
 * (`holdings-statement.ts`) through GraphQL `queryShell`, a NULL as `""`.
 * Captured from the ledger service on the ledger below, on 2026-12-06.
 *
 * ```beancount
 * option "operating_currency" "USD"
 * 2026-07-01 * "acquire QAMIRROR"     ; quoted in USD only
 *   Assets:QaMirror   1 QAMIRROR {10.00 EUR}
 * 2026-07-15 price QAMIRROR 20.00 USD
 * 2026-08-20 price QAMIRROR 99.00 USD
 * 2026-07-01 * "margin buy VEUR"      ; never quoted
 *   Assets:QaMargin   10 VEUR {50.00 EUR}
 *   Assets:QaMargin  -400.00 EUR
 * 2026-07-01 * "buy VTI EUR"          ; VTI is quoted in USD only
 *   Assets:BrokerEur   10 VTI {180.00 EUR}       ; beside 500.00 EUR cash
 * 2026-07-01 * "buy VTI EUR in USD broker"
 *   Assets:BrokerUsd   10 VTI {180.00 EUR}       ; beside 500.00 USD cash
 * 2026-09-15 * "later VTI"            ; the engine read 190 as VTI's EUR price
 *   Assets:Later   2 VTI {190.00 EUR}
 * 2026-07-03 * "mixed lots"
 *   Assets:Mixed   3 VTI {180.00 EUR}
 *   Assets:Mixed   2 VTI {190.00 EUR}
 *   Assets:Mixed   4 VTI {200.00 USD}
 *   Assets:Mixed   50.00 EUR
 * 2026-10-21 price VTI 210.00 USD
 * 2026-07-01 * "buy BTC"
 *   Assets:Crypto   1 BTC {30000 USD}
 * 2026-08-01 price BTC 60000 USD
 * 2026-07-02 * "buy ETH in BTC"       ; quoted the other way round
 *   Assets:Crypto   40 ETH {0.04 BTC}
 * 2026-08-01 price BTC 20 ETH
 * 2026-07-01 * "cutoff"
 *   Assets:Cutoff   5 QACUTOFF {90 EUR}
 * 2026-08-01 price QACUTOFF 99 EUR
 * 2099-01-01 price QACUTOFF 1000 EUR  ; after today: not read
 * ```
 *
 * Each transaction balances against `Equity:Opening`.
 */
export const PRICES = {
  headers: ["date", "currency", "rate", "quote"],
  rows: [
    ["2026-07-15", "QAMIRROR", "20.00", "USD"],
    ["2026-08-01", "BTC", "60000", "USD"],
    ["2026-08-01", "BTC", "20", "ETH"],
    ["2026-08-01", "QACUTOFF", "99", "EUR"],
    ["2026-08-20", "QAMIRROR", "99.00", "USD"],
    ["2026-10-21", "VTI", "210.00", "USD"],
  ],
};

export const LOTS = {
  headers: [
    "account",
    "units",
    "cost",
    "book_value",
    "acquisition_date",
    "currency",
    "cost_currency",
  ],
  rows: [
    [
      "Assets:BrokerEur",
      { EUR: "500.00" },
      "",
      { EUR: "500.00" },
      "",
      "EUR",
      "",
    ],
    [
      "Assets:BrokerEur",
      { VTI: "10" },
      "180.00",
      { EUR: "1800.00" },
      "2026-07-01",
      "VTI",
      "EUR",
    ],
    [
      "Assets:BrokerUsd",
      { USD: "500.00" },
      "",
      { USD: "500.00" },
      "",
      "USD",
      "",
    ],
    [
      "Assets:BrokerUsd",
      { VTI: "10" },
      "180.00",
      { EUR: "1800.00" },
      "2026-07-01",
      "VTI",
      "EUR",
    ],
    [
      "Assets:Crypto",
      { BTC: "1" },
      "30000",
      { USD: "30000" },
      "2026-07-01",
      "BTC",
      "USD",
    ],
    [
      "Assets:Crypto",
      { ETH: "40" },
      "0.04",
      { BTC: "1.60" },
      "2026-07-02",
      "ETH",
      "BTC",
    ],
    [
      "Assets:Cutoff",
      { QACUTOFF: "5" },
      "90",
      { EUR: "450" },
      "2026-07-01",
      "QACUTOFF",
      "EUR",
    ],
    [
      "Assets:Later",
      { VTI: "2" },
      "190.00",
      { EUR: "380.00" },
      "2026-09-15",
      "VTI",
      "EUR",
    ],
    ["Assets:Mixed", { EUR: "50.00" }, "", { EUR: "50.00" }, "", "EUR", ""],
    [
      "Assets:Mixed",
      { VTI: "3" },
      "180.00",
      { EUR: "540.00" },
      "2026-07-03",
      "VTI",
      "EUR",
    ],
    [
      "Assets:Mixed",
      { VTI: "2" },
      "190.00",
      { EUR: "380.00" },
      "2026-07-03",
      "VTI",
      "EUR",
    ],
    [
      "Assets:Mixed",
      { VTI: "4" },
      "200.00",
      { USD: "800.00" },
      "2026-07-03",
      "VTI",
      "USD",
    ],
    [
      "Assets:QaMargin",
      { EUR: "-400.00" },
      "",
      { EUR: "-400.00" },
      "",
      "EUR",
      "",
    ],
    [
      "Assets:QaMargin",
      { VEUR: "10" },
      "50.00",
      { EUR: "500.00" },
      "2026-07-01",
      "VEUR",
      "EUR",
    ],
    [
      "Assets:QaMirror",
      { QAMIRROR: "1" },
      "10.00",
      { EUR: "10.00" },
      "2026-07-01",
      "QAMIRROR",
      "EUR",
    ],
  ],
};

export const BY_ACCOUNT = {
  headers: ["account", "units", "book_value", "currency", "cost_currency"],
  rows: [
    ["Assets:BrokerEur", { EUR: "500.00" }, { EUR: "500.00" }, "EUR", ""],
    ["Assets:BrokerEur", { VTI: "10" }, { EUR: "1800.00" }, "VTI", "EUR"],
    ["Assets:BrokerUsd", { USD: "500.00" }, { USD: "500.00" }, "USD", ""],
    ["Assets:BrokerUsd", { VTI: "10" }, { EUR: "1800.00" }, "VTI", "EUR"],
    ["Assets:Crypto", { BTC: "1" }, { USD: "30000" }, "BTC", "USD"],
    ["Assets:Crypto", { ETH: "40" }, { BTC: "1.60" }, "ETH", "BTC"],
    ["Assets:Cutoff", { QACUTOFF: "5" }, { EUR: "450" }, "QACUTOFF", "EUR"],
    ["Assets:Later", { VTI: "2" }, { EUR: "380.00" }, "VTI", "EUR"],
    ["Assets:Mixed", { EUR: "50.00" }, { EUR: "50.00" }, "EUR", ""],
    ["Assets:Mixed", { VTI: "5" }, { EUR: "920.00" }, "VTI", "EUR"],
    ["Assets:Mixed", { VTI: "4" }, { USD: "800.00" }, "VTI", "USD"],
    ["Assets:QaMargin", { EUR: "-400.00" }, { EUR: "-400.00" }, "EUR", ""],
    ["Assets:QaMargin", { VEUR: "10" }, { EUR: "500.00" }, "VEUR", "EUR"],
    ["Assets:QaMirror", { QAMIRROR: "1" }, { EUR: "10.00" }, "QAMIRROR", "EUR"],
  ],
};

export const BY_CURRENCY = {
  headers: ["units", "average_cost", "book_value", "currency", "cost_currency"],
  rows: [
    [{ BTC: "1" }, "30000", { USD: "30000" }, "BTC", "USD"],
    [{ ETH: "40" }, "0.04", { BTC: "1.60" }, "ETH", "BTC"],
    [{ EUR: "150.00" }, "", { EUR: "150.00" }, "EUR", ""],
    [{ QACUTOFF: "5" }, "90", { EUR: "450" }, "QACUTOFF", "EUR"],
    [{ QAMIRROR: "1" }, "10.00", { EUR: "10.00" }, "QAMIRROR", "EUR"],
    [{ USD: "500.00" }, "", { USD: "500.00" }, "USD", ""],
    [{ VEUR: "10" }, "50.00", { EUR: "500.00" }, "VEUR", "EUR"],
    [
      { VTI: "27" },
      "181.4814814814814814814814815",
      { EUR: "4900.00" },
      "VTI",
      "EUR",
    ],
    [{ VTI: "4" }, "200.00", { USD: "800.00" }, "VTI", "USD"],
  ],
};

export const BY_COST_CURRENCY = {
  headers: ["units", "book_value", "currency", "cost_currency"],
  rows: [
    [{ EUR: "150.00" }, { EUR: "150.00" }, "EUR", ""],
    [{ USD: "500.00" }, { USD: "500.00" }, "USD", ""],
    [{ ETH: "40" }, { BTC: "1.60" }, "ETH", "BTC"],
    [{ QACUTOFF: "5" }, { EUR: "450" }, "QACUTOFF", "EUR"],
    [{ QAMIRROR: "1" }, { EUR: "10.00" }, "QAMIRROR", "EUR"],
    [{ VEUR: "10" }, { EUR: "500.00" }, "VEUR", "EUR"],
    [{ VTI: "27" }, { EUR: "4900.00" }, "VTI", "EUR"],
    [{ BTC: "1" }, { USD: "30000" }, "BTC", "USD"],
    [{ VTI: "4" }, { USD: "800.00" }, "VTI", "USD"],
  ],
};
