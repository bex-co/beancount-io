import type { BeancountError, DirectiveJson } from "@rustledger/wasm";
import { checkCurrencyAccounts } from "../currency-accounts";

/**
 * w31-routine/313: stock's currency_accounts opens each `<base>:<CURRENCY>` account it
 * books a leg to, and bean-check 3.2.3 reads a balance, note, close, pad or
 * document naming one clean. The engine opens and books them too, but its
 * checks read those directives as naming an account never opened. The stream
 * and errors are scripted as the engine returns them (WASM-free);
 * `yarn verify:rustledger` runs the same rows through the live engine.
 */
const PLUGIN =
  'plugin "beancount.plugins.currency_accounts" "Equity:CurrencyAccounts"';
const HEAD = [
  PLUGIN,
  "2026-01-01 open Assets:USD USD",
  "2026-01-01 open Assets:EUR EUR",
  "2026-01-01 open Expenses:Fx",
  '2026-03-01 * "Exchange"',
  "  Assets:USD  -110.00 USD @ 0.90 EUR",
  "  Assets:EUR   99.00 EUR",
];
const open = (account: string): DirectiveJson => ({
  type: "open",
  date: "2026-01-01",
  account,
  currencies: [],
});
const exchange = (date = "2026-03-01"): DirectiveJson => ({
  type: "transaction",
  date,
  flag: "*",
  narration: "Exchange",
  tags: [],
  links: [],
  postings: [
    { account: "Assets:USD", units: { number: "-110.00", currency: "USD" } },
    { account: "Assets:EUR", units: { number: "99.00", currency: "EUR" } },
    {
      account: "Equity:CurrencyAccounts:EUR",
      units: { number: "-99.00", currency: "EUR" },
    },
    {
      account: "Equity:CurrencyAccounts:USD",
      units: { number: "110.00", currency: "USD" },
    },
  ],
});
/** The engine's stream: the written opens, then the plugin's, and the legs. */
const stream = (...rest: DirectiveJson[]): DirectiveJson[] => [
  open("Assets:USD"),
  open("Assets:EUR"),
  open("Expenses:Fx"),
  open("Equity:CurrencyAccounts:EUR"),
  open("Equity:CurrencyAccounts:USD"),
  exchange(),
  ...rest,
];
const engineError = (
  message: string,
  line: number,
  code = "E1001",
): BeancountError => ({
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
const neverOpened = (account: string, line: number) =>
  engineError(`Account ${account} was never opened`, line);
const unknown = (account: string, line: number) =>
  engineError(`Invalid reference to unknown account '${account}'`, line);
const run = (
  lines: string[],
  directives: DirectiveJson[],
  errors: BeancountError[],
) =>
  checkCurrencyAccounts(
    directives,
    errors,
    { "main.bean": lines.join("\n") },
    "main.bean",
  );
const located = (errors: readonly BeancountError[]) =>
  errors.map((error) => [error.code, error.line, error.message]);

describe("checkCurrencyAccounts", () => {
  const USD = "Equity:CurrencyAccounts:USD";
  const EUR = "Equity:CurrencyAccounts:EUR";
  const balance = (amount: string): DirectiveJson => ({
    type: "balance",
    date: "2026-03-05",
    account: USD,
    amount: { number: amount, currency: "USD" },
  });

  it("reads a balance of the leg it booked clean, as bean-check does", () => {
    const { errors, unchecked } = run(
      [...HEAD, `2026-03-05 balance ${USD} 110.00 USD`],
      stream(balance("110.00")),
      [neverOpened(USD, 8)],
    );
    expect(errors).toEqual([]);
    expect([...unchecked]).toEqual([USD]);
  });

  it("keeps a failing balance's own error, and only that", () => {
    const failed = engineError(
      `Balance failed for ${USD}: expected 999.00 USD, got 110.00 USD`,
      8,
      "E2001",
    );
    const { errors } = run(
      [...HEAD, `2026-03-05 balance ${USD} 999.00 USD`],
      stream(balance("999.00")),
      [neverOpened(USD, 8), failed],
    );
    expect(errors).toEqual([failed]);
  });

  it("reads a note, a close and a document clean; a missing file stays", () => {
    const missing = engineError(
      "Document file not found: /tmp/x.pdf",
      10,
      "E8001",
    );
    const { errors } = run(
      [
        ...HEAD,
        `2026-03-05 note ${USD} "check fx"`,
        `2026-03-05 close ${EUR}`,
        `2026-03-05 document ${USD} "/tmp/x.pdf"`,
      ],
      stream(
        { type: "note", date: "2026-03-05", account: USD, comment: "check fx" },
        { type: "document", date: "2026-03-05", account: USD, path: "/x" },
        { type: "close", date: "2026-03-05", account: EUR },
      ),
      [unknown(USD, 8), neverOpened(EUR, 9), unknown(USD, 10), missing],
    );
    expect(errors).toEqual([missing]);
  });

  it("drops a pad's target and source errors, and names both accounts", () => {
    const { errors, unchecked } = run(
      [
        ...HEAD,
        `2026-03-04 pad ${USD} Expenses:Fx`,
        `2026-03-04 pad Assets:EUR ${EUR}`,
      ],
      stream(
        {
          type: "pad",
          date: "2026-03-04",
          account: USD,
          source_account: "Expenses:Fx",
        },
        {
          type: "pad",
          date: "2026-03-04",
          account: "Assets:EUR",
          source_account: EUR,
        },
      ),
      [
        engineError(`Pad target account ${USD} was never opened`, 8),
        engineError(`Pad source account ${EUR} was never opened`, 9),
      ],
    );
    expect(errors).toEqual([]);
    expect([...unchecked].sort()).toEqual([EUR, USD]);
  });

  it("keeps the error for a currency account the plugin never opened", () => {
    const GBP = "Equity:CurrencyAccounts:GBP";
    const error = neverOpened(GBP, 8);
    const { errors, unchecked } = run(
      [...HEAD, `2026-03-05 balance ${GBP} 0 GBP`],
      stream({
        type: "balance",
        date: "2026-03-05",
        account: GBP,
        amount: { number: "0", currency: "GBP" },
      }),
      [error],
    );
    expect(errors).toEqual([error]);
    expect(unchecked.size).toBe(0);
  });

  it("leaves every error alone without the plugin", () => {
    const error = neverOpened(USD, 7);
    const lines = HEAD.slice(1);
    const { errors } = run(
      [...lines, `2026-03-05 balance ${USD} 110.00 USD`],
      stream(balance("110.00")),
      [error],
    );
    expect(errors).toEqual([error]);
  });

  it("reads the base stock falls back to for an invalid config (w31-routine/190)", () => {
    const { errors } = run(
      [
        'plugin "beancount.plugins.currency_accounts" "CurrencyAccounts"',
        ...HEAD.slice(1),
        `2026-03-05 balance ${USD} 110.00 USD`,
      ],
      stream(balance("110.00")),
      [neverOpened(USD, 8)],
    );
    expect(errors).toEqual([]);
  });

  it("leaves an account the source opens to the engine", () => {
    // A written open is the engine's own: any error about it is its own too.
    const error = neverOpened(USD, 9);
    const { errors } = run(
      [
        ...HEAD,
        `2026-01-01 open ${USD}`,
        `2026-03-05 balance ${USD} 110.00 USD`,
      ],
      stream(balance("110.00")),
      [error],
    );
    expect(errors).toEqual([error]);
  });

  it("reports each posting after a close on its transaction's line", () => {
    const { errors } = run(
      [
        ...HEAD,
        `2026-03-05 close ${EUR}`,
        `2026-03-05 close ${USD}`,
        '2026-03-06 * "Exchange again"',
        "  Assets:USD  -10.00 USD @ 0.90 EUR",
        "  Assets:EUR   9.00 EUR",
      ],
      stream(
        { type: "close", date: "2026-03-05", account: EUR },
        { type: "close", date: "2026-03-05", account: USD },
        exchange("2026-03-06"),
      ),
      [neverOpened(EUR, 8), neverOpened(USD, 9)],
    );
    expect(located(errors)).toEqual([
      [
        "E1003",
        10,
        `Posting to inactive account ${EUR} on 2026-03-06 (closed on 2026-03-05)`,
      ],
      [
        "E1003",
        10,
        `Posting to inactive account ${USD} on 2026-03-06 (closed on 2026-03-05)`,
      ],
    ]);
  });

  it("reports a second close as the engine reports one of any account", () => {
    const { errors } = run(
      [...HEAD, `2026-03-06 close ${EUR}`, `2026-03-05 close ${EUR}`],
      stream(
        { type: "close", date: "2026-03-05", account: EUR },
        { type: "close", date: "2026-03-06", account: EUR },
      ),
      [neverOpened(EUR, 8), neverOpened(EUR, 9)],
    );
    expect(located(errors)).toEqual([
      ["E1003", 8, `Account ${EUR} already closed`],
    ]);
  });
});
