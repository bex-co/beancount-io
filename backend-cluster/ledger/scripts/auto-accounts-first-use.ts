/**
 * `auto_accounts` opens an account on the first directive that names it, of
 * any kind, on the live engine through the real services (w31/309). The
 * engine's opens it on its first posting, balance or pad, so a note,
 * document or close dated earlier read "Account … used on … but not opened
 * until …", and a write preview that added such a note was refused. The
 * expected errors and lines are `bean-check` 3.2.3's on the same text.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { parseLedgerFiles } from "@/foundation/rustledger";
import { preview, reported } from "./plugin-order";

const SALARY = [
  '2025-01-05 * "Salary"',
  "  Assets:Cash  100.00 USD",
  "  Income:Salary",
];

function fail(message: string): never {
  throw new Error(`auto_accounts first use: ${message}`);
}

/** The ledger's errors and its opens, as `date account`. */
async function read(plugin: string, body: string[]) {
  const text = [`plugin "beancount.plugins.${plugin}"`, ...body].join("\n");
  const { directives } = await parseLedgerFiles(
    { "main.bean": text },
    "main.bean",
  );
  return {
    errors: await reported(text),
    opens: directives.flatMap((directive) =>
      directive.type === "open"
        ? [`${directive.date} ${directive.account}`]
        : [],
    ),
  };
}

export async function verifyAutoAccountsFirstUse(): Promise<void> {
  const cases: Array<
    [string, string, string[], (readonly [number | null, string])[], string]
  > = [
    [
      "a note first",
      "auto_accounts",
      ['2025-01-01 note Assets:Cash "Opened"', ...SALARY],
      [],
      "2025-01-01 Assets:Cash",
    ],
    [
      "a document first",
      "auto_accounts",
      ['2025-01-01 document Assets:Cash "statement.pdf"', ...SALARY],
      [],
      "2025-01-01 Assets:Cash",
    ],
    [
      "a note under auto",
      "auto",
      ['2025-01-01 note Assets:Cash "Opened"', ...SALARY],
      [],
      "2025-01-01 Assets:Cash",
    ],
    [
      "a note written after the posting",
      "auto_accounts",
      [...SALARY, '2025-01-01 note Assets:Cash "Opened"'],
      [],
      "2025-01-01 Assets:Cash",
    ],
    [
      "a note before a balance",
      "auto_accounts",
      [
        '2025-01-01 note Assets:Cash "Opened"',
        "2025-01-05 balance Assets:Cash 0 USD",
      ],
      [],
      "2025-01-01 Assets:Cash",
    ],
    [
      "a note before a pad",
      "auto_accounts",
      [
        '2025-01-01 note Assets:Cash "Opened"',
        "2025-01-05 pad Assets:Cash Equity:Opening",
        "2025-01-06 balance Assets:Cash 10 USD",
      ],
      [],
      "2025-01-01 Assets:Cash",
    ],
    [
      "a close first",
      "auto_accounts",
      [
        "2025-01-01 close Assets:Cash",
        ...SALARY,
        "2025-01-06 pad Assets:Cash Income:Salary",
        "2025-01-07 balance Assets:Cash 0 USD",
      ],
      // bean-check repeats the pad's for the padding it makes (w21/756).
      [
        [
          3,
          "Posting to inactive account Assets:Cash on 2025-01-05 (closed on 2025-01-01)",
        ],
        [6, "Invalid reference to inactive account 'Assets:Cash'"],
      ],
      "2025-01-01 Assets:Cash",
    ],
    // A written open keeps the note before it an error, as stock does.
    [
      "a written open after a note",
      "auto_accounts",
      [
        '2025-01-01 note Assets:Cash "Opened"',
        "2025-01-03 open Assets:Cash",
        ...SALARY,
      ],
      [
        [
          2,
          "Account Assets:Cash used on 2025-01-01 but not opened until 2025-01-03",
        ],
      ],
      "2025-01-03 Assets:Cash",
    ],
  ];
  for (const [what, plugin, body, errors, opened] of cases) {
    const found = await read(plugin, body);
    try {
      deepStrictEqual(found.errors, errors);
    } catch {
      fail(`${what} reports ${JSON.stringify(found.errors)}`);
    }
    if (!found.opens.includes(opened)) {
      fail(`${what} opens ${JSON.stringify(found.opens)}, not ${opened}`);
    }
  }
  const note = '2025-01-01 note Assets:Cash "Opened"';
  const ledger = [
    'option "operating_currency" "USD"',
    'plugin "beancount.plugins.auto_accounts"',
    ...SALARY,
  ];
  const added = await preview(
    ledger.join("\n"),
    [...ledger, note].join("\n"),
    "auto-accounts-first-use",
  );
  if (added.length > 0) {
    fail(`a preview that adds the note adds ${JSON.stringify(added)}`);
  }
  console.log(
    "✓ auto_accounts opens an account on its first note, document or close, and a preview that adds such a note adds no error (w31/309)",
  );
}
