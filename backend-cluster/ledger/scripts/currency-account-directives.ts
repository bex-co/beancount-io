/**
 * A balance, note, close, pad or document naming an account
 * `currency_accounts` opens, on the live engine through the real services
 * (w31-routine/313). Stock Beancount 3.2.3 opens `Equity:CurrencyAccounts:USD` and
 * the rest on the ledger's earliest date, before validation, so `bean-check`
 * and `bea check` read each such directive as on any other account.
 * rustledger 0.24.0 opens and books them too, but its checks read the
 * directive as naming an account never opened, and skip a pad into one: the
 * balance after it failed against the padding the stream serves.
 *
 * The errors below are stock `bean-check`'s on the same text, at stock's
 * lines; the service keeps the engine's words where it has its own for any
 * account (stock: `Balance failed for '…': expected … != accumulated …`,
 * `File does not exist`, `Invalid reference to inactive account`,
 * `Duplicate close directive`).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import {
  parseLedgerFiles,
  queryLedgerFilesResult,
} from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";

const USD = "Equity:CurrencyAccounts:USD";
const EUR = "Equity:CurrencyAccounts:EUR";
/** The exchange, lines 1–7: it books 110.00 USD and -99.00 EUR to the legs. */
const LEDGER = [
  'plugin "beancount.plugins.currency_accounts" "Equity:CurrencyAccounts"',
  "2026-01-01 open Assets:USD USD",
  "2026-01-01 open Assets:EUR EUR",
  "2026-01-01 open Expenses:Fx",
  '2026-03-01 * "Exchange"',
  "  Assets:USD  -110.00 USD @ 0.90 EUR",
  "  Assets:EUR   99.00 EUR",
  "",
].join("\n");
const AGAIN = [
  '2026-04-01 * "Exchange again"',
  "  Assets:USD  -10.00 USD @ 0.90 EUR",
  "  Assets:EUR   9.00 EUR",
];

/** Each appended text, from line 8, and stock's errors for it. */
const ROWS: [string, string[], [number, string][]][] = [
  ["the true balance", [`2026-03-05 balance ${USD} 110.00 USD`], []],
  [
    "a wrong balance",
    [`2026-03-05 balance ${USD} 999.00 USD`],
    [[8, `Balance failed for ${USD}: expected 999.00 USD, got 110.00 USD`]],
  ],
  ["a note", [`2026-03-05 note ${USD} "check fx"`], []],
  ["a close", [`2026-03-05 close ${EUR}`], []],
  [
    "a pad into one",
    [
      `2026-03-04 pad ${USD} Expenses:Fx`,
      `2026-03-05 balance ${USD} 120.00 USD`,
      "2026-03-06 balance Expenses:Fx -10.00 USD",
    ],
    [],
  ],
  [
    "a pad out of one",
    [
      `2026-03-04 pad Assets:USD ${USD}`,
      "2026-03-05 balance Assets:USD -100.00 USD",
    ],
    [],
  ],
  [
    "a document whose file is missing",
    [`2026-03-05 document ${USD} "/tmp/qa-w31-313.pdf"`],
    [[8, "Document file not found: /tmp/qa-w31-313.pdf"]],
  ],
  [
    "the controls",
    [
      '2026-03-05 * "post"',
      `  ${USD}  1.00 USD`,
      "  Assets:USD  -1.00 USD",
      `2026-03-05 custom "budget" ${USD} "monthly" 1.00 USD`,
    ],
    [],
  ],
  [
    "a posting after a close",
    [`2026-03-05 close ${EUR}`, ...AGAIN],
    [
      [
        9,
        `Posting to inactive account ${EUR} on 2026-04-01 (closed on 2026-03-05)`,
      ],
    ],
  ],
  [
    "a second close",
    [`2026-03-05 close ${EUR}`, `2026-03-06 close ${EUR}`],
    [[9, `Account ${EUR} already closed`]],
  ],
  [
    "a currency account the plugin never opened",
    ["2026-03-05 balance Equity:CurrencyAccounts:GBP 0 GBP"],
    [[8, "Account Equity:CurrencyAccounts:GBP was never opened"]],
  ],
];

export async function verifyCurrencyAccountDirectives(): Promise<void> {
  const main = "main.bean";
  const ledger = (lines: string[]) => `${LEDGER}${lines.join("\n")}\n`;
  // The raw engine still reads the plugin's accounts as never opened. Once
  // its checks see the opens its plugins add, drop checkCurrencyAccounts and
  // the pad recheck's `unchecked`.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { [main]: ledger([`2026-03-05 balance ${USD} 110.00 USD`]) },
    main,
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  deepStrictEqual(
    rawErrors,
    [`Account ${USD} was never opened`],
    "the raw engine reads a currency_accounts open in its checks now; check each row still reads as stock's, then drop the w31-routine/313 workaround",
  );

  for (const [name, lines, expected] of ROWS) {
    const { errors } = await parseLedgerFiles(
      { [main]: ledger(lines) },
      main,
      { repoPaths: [main] },
    );
    deepStrictEqual(
      errors.map((error) => [error.line, error.message]),
      expected,
      `under currency_accounts, ${name} naming one of its accounts reads as bean-check reads it (w31-routine/313)`,
    );
  }

  // The pad's padding counts in every balance, as stock's does.
  const rows = (
    await queryLedgerFilesResult(
      { [main]: ledger(ROWS[4]![1]) },
      main,
      "SELECT account, sum(position) WHERE account ~ 'CurrencyAccounts:USD|Fx' GROUP BY account ORDER BY account",
    )
  ).rows;
  deepStrictEqual(
    rows,
    [
      [USD, { positions: [{ units: { number: "120.00", currency: "USD" } }] }],
      [
        "Expenses:Fx",
        { positions: [{ units: { number: "-10.00", currency: "USD" } }] },
      ],
    ],
    "BQL reads a pad into a currency account at the padding bean-query reads (w31-routine/313)",
  );

  // Every write preview and gate (appendLedgerText, addLedgerEntries,
  // updateLedgerFiles, REST and GraphQL) diffs this error list.
  const { factory } = committingRepo({ [main]: LEDGER });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = {
    ledgerId: "synthetic/currency-account-directives",
    userId: undefined,
  };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: main,
          content: Buffer.from(
            ledger([
              `2026-03-05 balance ${USD} 110.00 USD`,
              `2026-03-05 note ${USD} "check fx"`,
              `2026-03-06 close ${EUR}`,
            ]),
          ).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    projected,
    { errorsBefore: 0, errorsAfter: 0, newErrors: [] },
    "appending a balance, note and close on currency accounts previews no new error (w31-routine/313)",
  );
  console.log(
    "✓ a balance, note, close, pad or document naming a currency_accounts account reads as bean-check reads it, and its write previews clean (w31-routine/313)",
  );
}
