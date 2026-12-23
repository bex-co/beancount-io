/**
 * An account opened again after its close, on the live engine through the
 * real services (w31-routine/454). Stock's `validate_active_accounts` adds an
 * account to its active set at each `open` and removes it at each `close`,
 * so the second open makes the account active again and bean-check reports
 * that open once ("Duplicate open directive"). The engine kept the account
 * closed for good: each later posting read "Posting to inactive account", a
 * pad "Invalid reference to inactive account", and a write preview refused
 * every posting to the account. The lines and the number of errors are
 * `bean-check` 3.2.3's on the same text; the words for a posting or pad are
 * the engine's.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { preview, reported } from "./plugin-order";

const COFFEE = "Expenses:Coffee";
const OPENED_AGAIN = `Account ${COFFEE} is opened again after its close on 2026-06-30`;
const INACTIVE = (date: string, closed = "2026-06-30") =>
  `Posting to inactive account ${COFFEE} on ${date} (closed on ${closed})`;
const PAD = `Invalid reference to inactive account '${COFFEE}'`;

/** The MCP QA run's repro: the account closed, then opened a second time. */
const REPRO = [
  "2026-01-01 open Assets:Cash USD",
  `2026-01-01 open ${COFFEE} USD`,
  "2026-01-01 open Equity:Opening USD",
  "",
  '2026-01-02 * "Opening"',
  "  Assets:Cash 100.00 USD",
  "  Equity:Opening",
  "",
  `2026-06-30 close ${COFFEE}`,
  "",
  `2026-09-01 open ${COFFEE} USD`,
];
const coffee = (date: string) => [
  "",
  `${date} * "Coffee"`,
  `  ${COFFEE} 4.00 USD`,
  "  Assets:Cash",
];
const text = (lines: string[]) => `${lines.join("\n")}\n`;

function fail(message: string): never {
  throw new Error(`reopened accounts: ${message}`);
}

export async function verifyReopenedAccounts(): Promise<void> {
  // The raw engine still reads the account closed after its second open.
  // Once it does not, check it matches stock on every row below, then drop
  // withReopenedAccounts and the rewording of its open.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": text([...REPRO, ...coffee("2026-09-15")]) },
    "main.bean",
  );
  const rawErrors = raw.getErrors().map((error) => error.message);
  raw.free();
  if (!rawErrors.includes(INACTIVE("2026-09-15"))) {
    fail(
      `the raw engine no longer reads a posting after the second open as inactive (got ${JSON.stringify(rawErrors)}); check it matches stock, then drop withReopenedAccounts (w31-routine/454)`,
    );
  }

  const cases: Array<[string, string[], Array<[number, string]>]> = [
    ["the repro", REPRO, [[11, OPENED_AGAIN]]],
    [
      "two coffees after the second open",
      [...REPRO, ...coffee("2026-09-15"), ...coffee("2026-10-15")],
      [[11, OPENED_AGAIN]],
    ],
    [
      "a pad and a balance after the second open",
      [
        ...REPRO,
        "",
        `2026-09-10 pad ${COFFEE} Equity:Opening`,
        "",
        `2026-09-11 balance ${COFFEE} 5.00 USD`,
      ],
      [[11, OPENED_AGAIN]],
    ],
    // Stock reports a posting between the close and the second open, after
    // the open, as the engine does since 0.25 (w6/m14).
    [
      "the control",
      [...REPRO.slice(0, 10), ...coffee("2026-07-15").slice(1), "", REPRO[10]!],
      [
        [15, OPENED_AGAIN],
        [11, INACTIVE("2026-07-15")],
      ],
    ],
    // A second close ends the account again; the engine named the first.
    [
      "a second close",
      [
        ...REPRO,
        ...coffee("2026-09-15"),
        "",
        `2026-10-01 close ${COFFEE}`,
        ...coffee("2026-10-15"),
        "",
        `2026-10-20 pad ${COFFEE} Equity:Opening`,
      ],
      // Stock reports the unused pad first, as the engine does since 0.25.
      [
        [23, "Unused Pad entry"],
        [11, OPENED_AGAIN],
        [17, `Account ${COFFEE} already closed`],
        [19, INACTIVE("2026-10-15", "2026-10-01")],
        [23, PAD],
      ],
    ],
    // Stock sorts a day's opens before its closes: an open on the close's
    // day comes first, and the account stays closed.
    [
      "an open on the close's day",
      [...REPRO.slice(0, 10), `2026-06-30 open ${COFFEE} USD`, ...coffee("2026-09-15")],
      [
        [11, `Account ${COFFEE} is already open (opened on 2026-01-01)`],
        [13, INACTIVE("2026-09-15")],
      ],
    ],
  ];
  for (const [what, lines, errors] of cases) {
    const found = await reported(text(lines));
    try {
      deepStrictEqual(found, errors);
    } catch {
      fail(`${what} reads ${JSON.stringify(found)}`);
    }
  }

  // A write that posts to the account after its second open adds no error.
  const added = await preview(
    text(REPRO),
    text([...REPRO, ...coffee("2026-09-15")]),
    "reopened-coffee",
  );
  try {
    deepStrictEqual(added, []);
  } catch {
    fail(`a preview of a coffee after the second open adds ${JSON.stringify(added)}`);
  }
  console.log(
    "✓ an account opened again after its close is active from that open, as bean-check reads it (w31-routine/454)",
  );
}
