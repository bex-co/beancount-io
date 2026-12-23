/**
 * A blank posting stock drops because its transaction already balances is no
 * use of its account, on the live engine through the real services
 * (w31-routine/356). Stock fills a blank posting from its currency group's residual
 * and drops it where that residual is zero, so neither its account checks nor
 * its `auto_accounts` read the posting. The engine's read the transaction as
 * written: the account read never opened, closed or not yet opened, a write
 * preview listed that as new and refused the commit, and `auto_accounts`
 * opened the account. The expected errors, lines and accounts are
 * `bean-check` 3.2.3's on the same text. The structured write's precheck
 * refused such a leg too, though its preview said valid (w31-routine/456).
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { LedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { checkTransactionBalance } from "@/features/ledger/utils/transaction-balance";
import { entryInputToText } from "@/foundation/rustledger/entry-build";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { preview } from "./plugin-order";
import { singleFileRepoFactory } from "./single-file-repo";

const TIPS = "Expenses:Tips";
const OPENS = [
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Assets:Cash",
];
/** The MCP QA run's repro, its tip leg on `legs`, under `head`. */
const ledger = (
  head: string[],
  legs: string[] = [`  ${TIPS}`],
  after: string[] = [],
) =>
  [
    ...head,
    ...OPENS,
    "",
    '2026-01-02 * "Cafe" "coffee, tip leg left blank"',
    "  Expenses:Food:Coffee  4.50 USD",
    "  Assets:Cash  -4.50 USD",
    ...legs,
    ...after,
    "",
  ].join("\n");
const AUTO = ['plugin "beancount.plugins.auto_accounts"', ""];
const REPRO = ledger([]);

function fail(message: string): never {
  throw new Error(`dropped blank postings: ${message}`);
}

/** The ledger's errors as `[line, message]`, and its accounts, as served. */
async function served(name: string, source: string) {
  const factory = singleFileRepoFactory(source) as never;
  const errors = await new LedgerDataService(factory, {} as never).getErrors({
    ledgerId: `synthetic/dropped-blank-${name}`,
    userId: undefined,
  });
  const accounts = await new LedgerAccountService(
    factory,
    {} as never,
  ).getAccounts("synthetic", `dropped-blank-${name}`);
  return {
    errors: errors.map((error) => [error.source?.lineno ?? null, error.message]),
    accounts: [...accounts].sort(),
  };
}

export async function verifyDroppedBlankPostings(): Promise<void> {
  // The raw engine still reads the dropped posting's account. Once it does
  // not, check it matches stock, then drop withoutDroppedBlankPostingErrors.
  // Since 0.25 its auto_accounts opens no account only such a posting names,
  // as stock's (w6/m14).
  const mod = await loadRustledger();
  const raw = (text: string) => {
    const read = mod.Ledger.fromFiles({ "main.bean": text }, "main.bean");
    const found = {
      errors: read.getErrors().map((error) => error.message),
      opens: read
        .getDirectives()
        .flatMap((directive) =>
          directive.type === "open" ? [directive.account] : [],
        ),
    };
    read.free();
    return found;
  };
  try {
    deepStrictEqual(raw(REPRO).errors, [`Account ${TIPS} was never opened`]);
    deepStrictEqual(raw(ledger(AUTO)).opens, [
      "Expenses:Food:Coffee",
      "Assets:Cash",
    ]);
  } catch {
    fail(
      `the raw engine no longer reads the dropped posting's account, or its auto_accounts opens it again (got ${JSON.stringify([raw(REPRO), raw(ledger(AUTO))])}); check it matches stock, then drop withoutDroppedBlankPostingErrors`,
    );
  }

  const coffee = ["Assets:Cash", "Expenses:Food:Coffee"];
  const cases: Array<[string, string, (string | number | null)[][], string[]]> =
    [
      ["the repro", REPRO, [], coffee],
      [
        "a closed account",
        ledger([`2025-12-01 open ${TIPS}`, `2026-01-01 close ${TIPS}`]),
        [],
        [...coffee, TIPS],
      ],
      [
        "an account opened later",
        ledger([`2026-03-01 open ${TIPS}`]),
        [],
        [...coffee, TIPS],
      ],
      ["auto_accounts", ledger(AUTO), [], coffee],
      [
        "auto_accounts and a later tip",
        ledger(
          AUTO,
          [`  ${TIPS}`],
          ["", '2026-01-10 * "Tip"', `  ${TIPS}  1.00 USD`, "  Assets:Cash"],
        ),
        [],
        [...coffee, TIPS],
      ],
      [
        "the tip filled in another currency",
        ledger(
          ["2026-01-01 open Assets:Wallet"],
          ["  Assets:Wallet  -5.00 EUR", `  ${TIPS}`],
        ),
        [[5, `Account ${TIPS} was never opened`]],
        ["Assets:Cash", "Assets:Wallet", "Expenses:Food:Coffee"],
      ],
      [
        "nounused",
        ledger([
          'plugin "beancount.plugins.nounused"',
          "",
          `2026-01-01 open ${TIPS}`,
        ]),
        [[3, `Unused account '${TIPS}'`]],
        [...coffee, TIPS],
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

  // The write the MCP QA run previewed: appending the coffee.
  const fresh = await preview(
    [...OPENS, ""].join("\n"),
    REPRO,
    "dropped-blank-preview",
  );
  if (fresh.length > 0) {
    fail(`appending the repro previews new errors ${JSON.stringify(fresh)}`);
  }

  // The same coffee written as a structured entry (`addLedgerEntries`): the
  // precheck refused it "already balances" while the preview, which skips
  // the precheck, said valid (w31-routine/456). The text keeps the blank leg,
  // and BQL books the two amounts, as stock does.
  const postings = [
    {
      account: "Expenses:Food:Coffee",
      units: { number: "4.50", currency: "USD" },
    },
    { account: "Assets:Cash", units: { number: "-4.50", currency: "USD" } },
    { account: TIPS },
  ];
  const precheck = checkTransactionBalance(postings);
  if (!precheck.ok) {
    fail(`the structured precheck refuses the repro ${JSON.stringify(precheck)}`);
  }
  const written = `${[...OPENS, ""].join("\n")}\n${entryInputToText({
    type: "transaction",
    entry: {
      date: "2026-01-02",
      flag: "*",
      payee: "Cafe",
      narration: "coffee, tip leg left blank",
      postings,
    },
  })}`;
  if (!written.split("\n").includes(`  ${TIPS}`)) {
    fail(`the structured repro is written without its blank leg: ${written}`);
  }
  const structured = await preview(
    [...OPENS, ""].join("\n"),
    written,
    "dropped-blank-structured",
  );
  const booked = await new LedgerShellService(
    singleFileRepoFactory(written) as never,
    {} as never,
  ).queryShell({
    ledgerId: "synthetic/dropped-blank-structured",
    userId: undefined,
    query: "SELECT account, position",
  });
  try {
    deepStrictEqual(
      { structured, booked: booked.table?.rows },
      {
        structured: [],
        booked: [
          ["Expenses:Food:Coffee", "4.50 USD"],
          ["Assets:Cash", "-4.50 USD"],
        ],
      },
    );
  } catch {
    fail(
      `the structured repro previews ${JSON.stringify(structured)} and books ${JSON.stringify(booked.table?.rows)}`,
    );
  }
  console.log(
    "✓ a blank posting stock drops because its transaction already balances raises no account error, opens nothing under auto_accounts, and previews and commits clean as text or a structured entry (w31-routine/356, w31-routine/456)",
  );
}
