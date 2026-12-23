/**
 * A transaction stock's parser drops at an error only the ledger's own scan
 * finds, on the live engine through the real services (w31-routine/274).
 *
 * A second flag, `txn`, a lone `#`, a capital or a date after a header's flag
 * (`2026-02-01 ** "Cafe" "Latte"`, `* !`, `txn *`, `*txn`, `* #`, `* X`) is
 * Beancount 3.2.3's `syntax error, unexpected <TOKEN>`; rustledger 0.24.0
 * reads past it and books the transaction. So does every line the scan finds
 * stock's error in while the engine reads it clean (`Expenses:Food:`, `5.00
 * USD,`, `{1 USD}}`, `ref: (1`, a `|` after the header's tags, `P*`): the
 * error was reported, and the transaction still counted in every balance and
 * BQL result. `ledgerFromFiles` now hands the engine each such directive
 * blank, as stock drops it.
 *
 * The errors below are stock `bean-check`'s on the same text, at its lines;
 * the ledger adds what to write instead after a colon. A balance in stock's
 * BQL reads no Expenses:Food row for any of them.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { parseableFiles } from "@/foundation/rustledger/parseable-files";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { LedgerShellService } from "@/features/ledger/service/ledger-shell-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { committingRepo } from "./entry-move";
import { fileMapRepoFactory } from "./single-file-repo";

const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food USD",
  "2026-01-01 open Assets:Broker",
  "",
];
/** The note's fixture: `header` on line 5, Food 5.00 USD, an elided cash leg. */
const entry = (header: string, ...body: string[]) =>
  [
    ...OPENS,
    `2026-02-01 ${header}`,
    ...(body.length > 0
      ? body
      : ["  Expenses:Food  5.00 USD", "  Assets:Cash"]),
    "",
  ].join("\n");
const HEADER = (token: string) =>
  `syntax error, unexpected ${token}, expecting end of file or EOL or TAG or LINK`;

/** Part A: each header, and stock's error on line 5. */
const HEADERS: Array<[string, string]> = [
  ['** "Cafe" "Latte"', HEADER("ASTERISK")],
  ['!* "Cafe" "Latte"', HEADER("ASTERISK")],
  ['* * "Cafe" "Latte"', HEADER("ASTERISK")],
  ['* ! "Cafe" "Latte"', HEADER("FLAG")],
  ['*! "Cafe" "Latte"', HEADER("FLAG")],
  ['!! "Cafe" "Latte"', HEADER("FLAG")],
  ['* & "Cafe" "Latte"', HEADER("FLAG")],
  ['* ? "Cafe" "Latte"', HEADER("FLAG")],
  ['* % "Cafe" "Latte"', HEADER("FLAG")],
  ['txn * "Cafe" "Latte"', HEADER("ASTERISK")],
  ['* txn "Cafe" "Latte"', HEADER("TXN")],
  ['*txn "Cafe" "Latte"', HEADER("TXN")],
  ['txntxn "Cafe" "Latte"', HEADER("TXN")],
  ['* # "Cafe" "Latte"', HEADER("HASH")],
  ['*# "Cafe" "Latte"', HEADER("HASH")],
  ['# # "Cafe" "Latte"', HEADER("HASH")],
  ['* X "Cafe" "Latte"', HEADER("CAPITAL")],
  ['* P "Cafe" "Latte"', HEADER("CAPITAL")],
  ['* M "Cafe" "Latte"', HEADER("CAPITAL")],
  ['* 2026-01-01 "Cafe" "Latte"', HEADER("DATE")],
];
/** Part B: a line only the scan refuses, its line, and stock's error. */
const LINES: Array<[string, string, number, string]> = [
  [
    "a | after the header's tags",
    entry('* "Cafe" "Latte" #t |'),
    5,
    HEADER("PIPE"),
  ],
  [
    "an account with a colon after it",
    entry('* "Cafe" "Latte"', "  Expenses:Food:  5.00 USD", "  Assets:Cash"),
    6,
    "syntax error, unexpected COLON, expecting end of file or EOL or ATAT or AT",
  ],
  [
    "a comma after a posting's amount",
    entry('* "Cafe" "Latte"', "  Expenses:Food  5.00 USD,", "  Assets:Cash"),
    6,
    "syntax error, unexpected COMMA, expecting end of file or EOL or ATAT or AT",
  ],
  [
    "a second } after a cost",
    entry(
      '* "Cafe" "Latte"',
      "  Expenses:Food  5.00 USD",
      "  Assets:Broker  1 QAB {1 USD}}",
      "  Assets:Cash",
    ),
    7,
    "syntax error, unexpected RCURLCURL, expecting RCURL or COMMA",
  ],
  [
    "a ( a key's value never closes",
    entry(
      '* "Cafe" "Latte"',
      "  ref: (1",
      "  Expenses:Food  5.00 USD",
      "  Assets:Cash",
    ),
    7,
    "syntax error, unexpected EOL",
  ],
  [
    "P* where the flag goes",
    entry('P* "Cafe" "Latte"'),
    5,
    "Invalid token: 'P*'",
  ],
];

/** Each error, line and message, stock's part of the message only where `stock` gives it. */
const errorsOf = async (source: string) =>
  (
    await parseLedgerFiles({ "main.bean": source }, "main.bean", {
      today: "2099-01-01",
    })
  ).errors.map((error) => `${error.line} ${error.message}`);
/** The ledger's Expenses:Food balance through the BQL shell. */
const food = async (name: string, source: string) =>
  (
    await new LedgerShellService(
      fileMapRepoFactory({ "main.bean": source }) as never,
      {} as never,
    ).queryShell({
      ledgerId: `synthetic/header-flag-${name}`,
      userId: undefined,
      query:
        "SELECT account, sum(position) WHERE account = 'Expenses:Food' GROUP BY account",
    })
  ).table?.rows;
/** `messages` with the hint after stock's words cut off. */
const stockPart = (messages: string[], expected: string[]) =>
  messages.map((message) => {
    const stock = expected.find(
      (want) => message === want || message.startsWith(`${want}: `),
    );
    return stock === undefined ? message : message.slice(0, stock.length);
  });

export async function verifyHeaderFlagTokens(): Promise<void> {
  // Since 0.25 the raw engine refuses `**` and `Expenses:Food:` itself and
  // drops the transaction, as stock does, but in its own words
  // (`parse error: unexpected …`, w6/m14). Once it says stock's, the header
  // rule and the drop in `ledgerFromFiles` are the engine's.
  const mod = await loadRustledger();
  for (const [label, source] of [
    ["**", entry('** "Cafe" "Latte"')],
    ["Expenses:Food:", LINES[1]![1]],
  ] as const) {
    const files = parseableFiles({ "main.bean": source }, "main.bean");
    const raw = mod.Ledger.fromFiles(files, "main.bean");
    const booked = {
      valid: raw.isValid(),
      latte: raw
        .getDirectives()
        .filter(
          (directive: DirectiveJson) =>
            directive.type === "transaction" && directive.narration === "Latte",
        ).length,
      ownWords: mod
        .parseMultiFile(files, "main.bean")
        .errors.every((error) => error.message.startsWith("parse error")),
    };
    raw.free();
    deepStrictEqual(
      booked,
      { valid: false, latte: 0, ownWords: true },
      `the raw engine says stock's words for ${label} now, or books it again; check it reads as stock does, then drop the w31-routine/274 rule (w6/m14)`,
    );
  }

  for (const [header, message] of HEADERS) {
    const source = entry(header);
    const errors = await errorsOf(source);
    deepStrictEqual(
      {
        errors: stockPart(errors, [`5 ${message}`]),
        food: await food("a", source),
      },
      { errors: [`5 ${message}`], food: [] },
      `${header}: stock's error on its line, and nothing booked (w31-routine/274)`,
    );
  }
  for (const [label, source, line, message] of LINES) {
    const errors = await errorsOf(source);
    deepStrictEqual(
      {
        errors: stockPart(errors, [`${line} ${message}`]),
        food: await food("b", source),
      },
      { errors: [`${line} ${message}`], food: [] },
      `${label}: stock's error on its line, and nothing booked (w31-routine/274)`,
    );
  }

  // Controls. A token the engine refuses itself reads stock's words in
  // place of the engine's (w6/m14); a header stock reads books.
  for (const [header, token] of [
    ['* 5 "Cafe" "Latte"', "NUMBER"],
    ['* Assets:Cash "Cafe" "Latte"', "ACCOUNT"],
    ['* "Cafe" # "Latte"', "HASH"],
    ['* "Cafe" "Latte" !', "FLAG"],
  ]) {
    const source = entry(header!);
    const expected = `5 ${HEADER(token!)}`;
    deepStrictEqual(
      {
        errors: stockPart(await errorsOf(source), [expected]),
        food: await food("c", source),
      },
      { errors: [expected], food: [] },
      `control ${header}: stock's refusal stands in for the engine's (w31-routine/274, w6/m14)`,
    );
  }
  for (const header of [
    'M "Cafe" "Latte"',
    '*"Cafe" "Latte"',
    '* "Cafe" "Latte"#t',
  ]) {
    const source = entry(header);
    deepStrictEqual(
      { errors: await errorsOf(source), food: await food("d", source) },
      {
        errors: [],
        food: [["Expenses:Food", { USD: "5.00" }]],
      },
      `control ${header}: read clean and booked, as stock books it (w31-routine/274)`,
    );
  }

  // A token where the flag goes: stock's one error, in place of the engine's
  // on the header and each posting line below it.
  deepStrictEqual(
    stockPart(await errorsOf(entry('@ "Cafe" "Latte"')), [
      "5 syntax error, unexpected AT",
    ]),
    ["5 syntax error, unexpected AT"],
    "a @ where the flag goes reads stock's one error (w31-routine/274)",
  );
  deepStrictEqual(
    await errorsOf(entry('\'M "Cafe" "Latte"')),
    ["5 Invalid token: ''M'"],
    "an invalid token where the flag goes reads stock's one error (w31-routine/274)",
  );

  // Every write preview (appendLedgerText's dry run on MCP, REST and
  // GraphQL) diffs this error list: each row previews stock's error alone, so
  // `valid: false`.
  const { factory } = committingRepo({ "main.bean": OPENS.join("\n") });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/header-flag", userId: undefined };
  const baseline = () => service.getErrors(params);
  const previews: Array<[string, string, string]> = [
    ...HEADERS.map(
      ([header, message]) =>
        [header, entry(header), `5 ${message}`] as [string, string, string],
    ),
    ...LINES.map(
      ([label, source, line, message]) =>
        [label, source, `${line} ${message}`] as [string, string, string],
    ),
  ];
  for (const [label, source, expected] of previews) {
    const projected = await projectNewLedgerErrors(
      await service.checkProjectedErrors({
        ...params,
        overlays: [
          {
            path: "main.bean",
            content: Buffer.from(source).toString("base64"),
          },
        ],
      }),
      baseline,
    );
    deepStrictEqual(
      stockPart(
        projected.newErrors.map(
          (error) => `${error.source?.lineno} ${error.message}`,
        ),
        [expected],
      ),
      [expected],
      `${label}: the dry run previews stock's error (w31-routine/274)`,
    );
  }
  console.log(
    "✓ a transaction stock drops at an error only the scan finds is dropped, a second flag after a header's flag included (w31-routine/274)",
  );
}
