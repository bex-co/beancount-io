/**
 * One error per account a transaction names while the account is not open,
 * on the live engine through the real services (w31-routine/338). Stock's
 * `validate_active_accounts` reads an entry's accounts as a set; the engine
 * checked each posting until 0.25 (w6/m14), so a transaction that posted to
 * an unopened or closed account twice read the same error twice, every count
 * carried the copy, and a write preview listed it as new. The lines and the
 * number of errors are `bean-check` 3.2.3's on the same text; the words are
 * the engine's.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { preview, reported } from "./plugin-order";

const SNACKS = "Expenses:Snacks";
const NEVER = `Account ${SNACKS} was never opened`;
const CLOSED = (account: string) =>
  `Posting to inactive account ${account} on 2026-08-30 (closed on 2026-02-01)`;

const transaction = (narration: string, ...postings: string[]) => [
  `2026-08-30 * "${narration}"`,
  ...postings.map((posting) => `  ${posting}`),
];
/** The MCP QA run's repro, its accounts renamed. */
const REPRO = [
  "2026-01-01 open Assets:Cash",
  "",
  ...transaction(
    "two lines one unopened account",
    `${SNACKS}  1.00 USD`,
    `${SNACKS}  2.00 USD`,
    "Assets:Cash",
  ),
  "",
].join("\n");

function fail(message: string): never {
  throw new Error(`inactive account errors: ${message}`);
}

export async function verifyInactiveAccountErrors(): Promise<void> {
  // Since 0.25 the raw engine reports each account once per entry, as stock
  // does (w6/m14).
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": REPRO }, "main.bean");
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  try {
    deepStrictEqual(rawErrors, [NEVER]);
  } catch {
    fail(
      `the raw engine reports the repro other than once (got ${JSON.stringify(rawErrors)}) (w31-routine/338)`,
    );
  }

  const cases: Array<[string, string[], Array<[number, string]>]> = [
    ["the repro", REPRO.split("\n"), [[3, NEVER]]],
    [
      "two unopened accounts",
      [
        "2026-01-01 open Assets:Cash",
        "",
        ...transaction(
          "two accounts",
          `${SNACKS}  1.00 USD`,
          "Expenses:Drinks  2.00 USD",
          "Assets:Cash",
        ),
      ],
      // Stock reads them as a set, in an order that varies from run to run
      // (PYTHONHASHSEED); the engine's is by name since 0.25 (w6/m14).
      [
        [3, "Account Expenses:Drinks was never opened"],
        [3, NEVER],
      ],
    ],
    [
      "three postings",
      [
        "2026-01-01 open Assets:Cash",
        "",
        ...transaction(
          "three",
          `${SNACKS}  1.00 USD`,
          `${SNACKS}  2.00 USD`,
          `${SNACKS}  3.00 USD`,
          "Assets:Cash",
        ),
      ],
      [[3, NEVER]],
    ],
    [
      "a closed account",
      [
        "2026-01-01 open Assets:Cash",
        `2026-01-01 open ${SNACKS}`,
        `2026-02-01 close ${SNACKS}`,
        "",
        ...transaction(
          "closed",
          `${SNACKS}  1.00 USD`,
          `${SNACKS}  2.00 USD`,
          "Assets:Cash",
        ),
      ],
      [[5, CLOSED(SNACKS)]],
    ],
    [
      "an amount and an interpolated posting before the open",
      [
        "2026-01-01 open Assets:Cash",
        `2026-09-01 open ${SNACKS}`,
        "",
        ...transaction(
          "pre-open",
          `${SNACKS}  1.00 USD`,
          SNACKS,
          "Assets:Cash  -5.00 USD",
        ),
      ],
      [
        [
          4,
          `Account ${SNACKS} used on 2026-08-30 but not opened until 2026-09-01`,
        ],
      ],
    ],
    [
      "a child close_tree closed",
      [
        'plugin "beancount.plugins.close_tree"',
        "2026-01-01 open Assets:Cash",
        "2026-01-01 open Expenses:Food",
        "2026-01-01 open Expenses:Food:Snacks",
        "2026-02-01 close Expenses:Food",
        "",
        ...transaction(
          "close_tree",
          "Expenses:Food:Snacks  1.00 USD",
          "Expenses:Food:Snacks  2.00 USD",
          "Assets:Cash",
        ),
      ],
      [[7, CLOSED("Expenses:Food:Snacks")]],
    ],
    // Each copy amortize_over makes is an entry of its own, on its
    // original's line: stock reports the account once for each.
    [
      "amortize_over's copies",
      [
        'plugin "fava.plugins.amortize_over"',
        "2026-01-01 open Assets:Cash",
        "",
        '2026-01-15 * "insurance"',
        "  amortize_months: 3",
        "  Expenses:Insurance  300.00 USD",
        "  Assets:Cash",
      ],
      [
        [4, "Account Expenses:Insurance was never opened"],
        [4, "Account Expenses:Insurance was never opened"],
        [4, "Account Expenses:Insurance was never opened"],
      ],
    ],
  ];
  for (const [what, lines, errors] of cases) {
    const found = await reported(`${lines.join("\n")}\n`);
    try {
      deepStrictEqual(found, errors);
    } catch {
      fail(`${what} reads ${JSON.stringify(found)}`);
    }
  }

  // A write that only changes how many times one transaction names the
  // account adds no error; one that moves a posting to another transaction
  // adds one, as stock counts them.
  const once = REPRO.replace(`  ${SNACKS}  2.00 USD\n`, "");
  const another = [
    once,
    ...transaction("another", `${SNACKS}  2.00 USD`, "Assets:Cash"),
    "",
  ].join("\n");
  for (const [what, before, after, fresh] of [
    ["a second posting to it in its transaction", once, REPRO, []],
    ["a posting moved to a second transaction", REPRO, another, [NEVER]],
  ] as const) {
    const added = await preview(
      before,
      after,
      `inactive-${what.replace(/\W+/gu, "-")}`,
    );
    try {
      deepStrictEqual(added, fresh);
    } catch {
      fail(`a preview of ${what} adds ${JSON.stringify(added)}`);
    }
  }
  console.log(
    "✓ a transaction that posts to an unopened or closed account twice reads one error, and a preview counts it as stock does (w31-routine/338)",
  );
}
