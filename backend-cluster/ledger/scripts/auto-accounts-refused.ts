/**
 * `auto_accounts` opens no account of a transaction stock refuses before
 * booking, on the live engine through the real services (w31-routine/325). Stock's
 * booking drops such a transaction before any plugin runs, so its
 * auto_accounts never reads it. The engine's opens every account it names,
 * on its date: the Accounts list carried them, `nounused` reported each,
 * `leafonly` blamed a valid entry's parent, and a close before the entry
 * raised "Posting to inactive account" on it. The expected errors, lines and
 * accounts are `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { singleFileRepoFactory } from "./single-file-repo";

const STOCK = "You may not have more than one auto-posting per currency";
const SPLIT = [
  '2026-08-30 * "Lunch split"',
  "  Expenses:Food:Lunch  10.00 USD",
  "  Assets:Cash:Wallet",
  "  Liabilities:Card",
];
/** The MCP QA run's repro. */
const REPRO = [
  'plugin "beancount.plugins.auto_accounts"',
  'plugin "beancount.plugins.nounused"',
  "",
  ...SPLIT,
  "",
].join("\n");

function fail(message: string): never {
  throw new Error(`auto_accounts over a refused entry: ${message}`);
}

/** The ledger's errors as `[line, message]`, and its accounts, as served. */
async function served(name: string, source: string) {
  const factory = singleFileRepoFactory(source) as never;
  const errors = await new LedgerDataService(factory, {} as never).getErrors({
    ledgerId: `synthetic/auto-accounts-refused-${name}`,
    userId: undefined,
  });
  const accounts = await new LedgerAccountService(
    factory,
    {} as never,
  ).getAccounts("synthetic", `auto-accounts-refused-${name}`);
  return {
    errors: errors.map((error) => [error.source?.lineno ?? null, error.message]),
    accounts: [...accounts].sort(),
  };
}

export async function verifyAutoAccountsRefused(): Promise<void> {
  // The raw engine still opens the refused entry's accounts. Once it does
  // not, check it matches stock, then drop withoutUnreadAutoOpens.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": REPRO }, "main.bean");
  const rawOpens = raw
    .getDirectives()
    .flatMap((directive) =>
      directive.type === "open" ? [directive.account] : [],
    );
  raw.free();
  try {
    deepStrictEqual(rawOpens, [
      "Assets:Cash:Wallet",
      "Expenses:Food:Lunch",
      "Liabilities:Card",
    ]);
  } catch {
    fail(
      `the raw engine no longer opens the refused entry's accounts (got ${JSON.stringify(rawOpens)}); check it matches stock, then drop withoutUnreadAutoOpens (w31-routine/325)`,
    );
  }

  const cases: Array<[string, string, (string | number | null)[][], string[]]> =
    [
      ["the repro", REPRO, [[7, STOCK]], []],
      [
        "leafonly",
        [
          'plugin "beancount.plugins.auto_accounts"',
          'plugin "beancount.plugins.leafonly"',
          "",
          '2026-08-29 * "Snack"',
          "  Expenses:Food  5.00 USD",
          "  Assets:Cash:Wallet  -5.00 USD",
          "",
          ...SPLIT,
          "",
        ].join("\n"),
        [[11, STOCK]],
        ["Assets:Cash:Wallet", "Expenses:Food"],
      ],
      [
        "a close before it",
        [
          'plugin "beancount.plugins.auto_accounts"',
          "",
          "2026-01-04 close Assets:Bank:Checking",
          "",
          '2026-01-05 * "Lunch split"',
          "  Expenses:Food:Lunch  10.00 USD",
          "  Assets:Bank:Checking",
          "  Liabilities:Card",
          "",
        ].join("\n"),
        [[8, STOCK]],
        ["Assets:Bank:Checking"],
      ],
      [
        "a {} cost nothing gives a currency",
        [
          'plugin "beancount.plugins.auto_accounts"',
          'plugin "beancount.plugins.nounused"',
          "",
          '2026-08-30 * "Sell"',
          "  Assets:Old:Child  -1 VTI {}",
          "  Assets:Cash:Wallet",
          "",
        ].join("\n"),
        [[5, "Failed to categorize posting 1"]],
        [],
      ],
      [
        "a booked entry after it",
        [REPRO, '2026-08-31 * "Lunch"', "  Expenses:Food:Lunch  10.00 USD", "  Assets:Cash:Wallet", ""].join("\n"),
        [[7, STOCK]],
        ["Assets:Cash:Wallet", "Expenses:Food:Lunch"],
      ],
    ];
  for (const [what, source, errors, accounts] of cases) {
    const found = await served(what.replace(/\W+/gu, "-"), source);
    try {
      deepStrictEqual(found, { errors, accounts });
    } catch {
      fail(`${what} reads ${JSON.stringify(found)}`);
    }
  }
  console.log(
    "✓ auto_accounts opens no account of a transaction stock refuses before booking, and nounused, leafonly and closes read stock's opens (w31-routine/325)",
  );
}
