/**
 * A number expression nested 100,000 deep, on the live engine through the
 * real services (w31-routine/293). `Assets:Cash  ((((…5 USD` and `----…5 USD`
 * overflowed the stack of the scans that read a line as stock does, which
 * recursed once per `(` and sign, and rustledger 0.24.0's parser overflows
 * its own at about 4,500 `(` in a worker, so one such line failed every read
 * of its ledger on MCP, REST and GraphQL (`RustLedger worker failed`). Stock
 * 3.2.3's parser runs out of memory near 10,000 levels and reads none of the
 * file.
 *
 * Past `MAX_EXPRESSION_DEPTH` the expression is now an error at its first
 * token, the directive or line that holds it is handed to the engine blank,
 * and the rest of the ledger loads. At the limit, the engine reads the
 * expression as stock does (checked against stock `bean-check` 3.2.3).
 *
 * The raw engine's overflow is not pinned here: a trap would leave this
 * process's engine instance unusable for the checks after it.
 *
 * Each deep posting's read is timed through `grown` against the same read a
 * sixteenth as deep: a scan that recursed overflows at full depth, and one
 * that rescanned what it read grows with the square of the depth. A
 * wall-clock budget did not hold: CI takes about three times as long as a
 * laptop, and a loaded machine longer still.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual, ok } from "node:assert";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { scaled } from "@/foundation/rustledger/__tests__/growth";
import { MAX_EXPRESSION_DEPTH } from "@/foundation/rustledger/deep-expressions";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { committingRepo } from "./entry-move";

const DEEP = 100_000;
const LIMIT = MAX_EXPRESSION_DEPTH;
const TOO_DEEP = `Number expression nested more than ${LIMIT} levels deep`;

const OPENS = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Assets:Broker VTI",
  "2026-01-01 open Expenses:Food USD",
  "",
];

/** `posting` on line 6, a lunch after it, and a balance that holds once the lunch alone is booked. */
const ledger = (posting: string, balance = "-1.00 USD") =>
  [
    ...OPENS,
    '2026-03-01 * "Groceries"',
    `  ${posting}`,
    "  Expenses:Food",
    "",
    '2026-03-02 * "Lunch"',
    "  Assets:Cash  -1.00 USD",
    "  Expenses:Food",
    "",
    `2026-03-03 balance Assets:Cash ${balance}`,
    "",
  ].join("\n");

/** What a load of `source` reads: its validity, each error's line and message up to its hint, and the transactions. */
async function load(source: string) {
  const snapshot = await parseLedgerFiles({ "main.bean": source }, "main.bean", {
    today: "2099-01-01",
  });
  return {
    valid: snapshot.valid,
    errors: snapshot.errors
      .filter((error) => error.severity === "error")
      .map((error) => [error.line, error.message.split(": ")[0]])
      .sort((a, b) => Number(a[0]) - Number(b[0])),
    transactions: snapshot.directives.flatMap((directive) =>
      directive.type === "transaction" ? [directive.narration] : [],
    ),
  };
}

/**
 * Each deep posting, as deep as `deep`, with the syntax error stock's grammar
 * also finds on its line, if any.
 */
const ROWS: ReadonlyArray<
  readonly [string, (deep: number) => string, string?]
> = [
  ["closed (", (deep) => `Assets:Cash  ${"(".repeat(deep)}5${")".repeat(deep)} USD`],
  [
    "unclosed (",
    (deep) => `Assets:Cash  ${"(".repeat(deep)}5 USD`,
    "syntax error, unexpected CURRENCY",
  ],
  ["signs", (deep) => `Assets:Cash  ${"-".repeat(deep)}5 USD`],
  [
    "a cost after bare units",
    (deep) => `Assets:Broker  3 {${"(".repeat(deep)}5 USD}`,
    "syntax error, unexpected CURRENCY",
  ],
  ["a cost's signs", (deep) => `Assets:Broker  3 VTI {${"+".repeat(deep)}5 USD}`],
  [
    "a price",
    (deep) => `Assets:Cash  3 USD @ ${"-(".repeat(deep)}5${")".repeat(deep)} EUR`,
  ],
  ["a metadata value", (deep) => `key: ${"(".repeat(deep)}5${")".repeat(deep)}`],
];

export async function verifyDeepExpressions(): Promise<void> {
  // Each timed read ends in a comment of its own, so no read is answered from
  // the snapshot cache.
  let reads = 0;
  for (const [name, posting, stock] of ROWS) {
    const { value, ms, limit } = await scaled(DEEP, (deep) =>
      load(`${ledger(posting(deep))}; read ${(reads += 1)}\n`),
    );
    deepStrictEqual(
      value,
      {
        valid: false,
        errors: [[6, TOO_DEEP], ...(stock === undefined ? [] : [[6, stock]])],
        transactions: ["Lunch"],
      },
      `${name}: an error at its line, its transaction dropped, and the rest loads (w31-routine/293)`,
    );
    ok(
      ms < limit,
      `${name}: read in ${ms.toFixed(0)} ms, under ${limit.toFixed(0)} ms (64 times a sixteenth as deep)`,
    );
  }

  // A balance, a price, a custom value and a statement: each an error at its
  // line, and each handed to the engine blank.
  deepStrictEqual(
    await load(
      [
        ...OPENS,
        `2026-03-01 balance Assets:Cash ${"(".repeat(DEEP)}5${")".repeat(DEEP)} USD`,
        `2026-03-01 price VTI ${"-".repeat(DEEP)}5 USD`,
        `2026-03-01 custom "budget" ${"(".repeat(DEEP)}5${")".repeat(DEEP)} USD`,
        `pushmeta key: ${"(".repeat(DEEP)}5${")".repeat(DEEP)}`,
        '2026-03-02 * "Lunch"',
        "  Assets:Cash  -1.00 USD",
        "  Expenses:Food",
        "",
      ].join("\n"),
    ),
    {
      valid: false,
      errors: [
        [5, TOO_DEEP],
        [6, TOO_DEEP],
        [7, TOO_DEEP],
        [8, TOO_DEEP],
      ],
      transactions: ["Lunch"],
    },
    "a deep balance, price, custom value and pushmeta are each an error at their line (w31-routine/293)",
  );

  // At the limit the engine reads the expression, as stock does: 500 `(`
  // around -5 books -5, and 500 signs before 5 book 5, so the balance fails
  // by 10 as in stock.
  deepStrictEqual(
    await load(
      ledger(
        `Assets:Cash  ${"(".repeat(LIMIT - 1)}-5${")".repeat(LIMIT - 1)} USD`,
        "-6.00 USD",
      ),
    ),
    { valid: true, errors: [], transactions: ["Groceries", "Lunch"] },
    "an expression at the limit books as stock books it (w31-routine/293)",
  );
  const signs = await load(
    ledger(`Assets:Cash  ${"-".repeat(LIMIT)}5 USD`, "-6.00 USD"),
  );
  deepStrictEqual(
    [signs.errors.map(([line]) => line), signs.transactions],
    [[13], ["Groceries", "Lunch"]],
    "500 signs book as stock books them, and the balance fails as in stock (w31-routine/293)",
  );

  // Every write preview and gate (updateLedgerFiles' dry run on MCP and
  // REST, GraphQL's updateLedgerFile, appendLedgerText) diffs this error
  // list: a deep posting previews its error, and is refused without
  // allowInvalid.
  const { factory } = committingRepo({ "main.bean": OPENS.join("\n") });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/deep-expressions", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(
            ledger(`Assets:Cash  ${"-".repeat(DEEP)}5 USD`),
          ).toString("base64"),
        },
      ],
    }),
    () => service.getErrors(params),
  );
  deepStrictEqual(
    [
      projected.errorsBefore,
      projected.newErrors.map((error) => [
        error.source?.lineno,
        error.message.split(": ")[0],
      ]),
    ],
    [0, [[6, TOO_DEEP]]],
    "the dry run previews the error (w31-routine/293)",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "update");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.includes("would introduce 1 new bean-check error"),
    true,
    `the write is refused without allowInvalid (got ${refusal})`,
  );
  console.log(
    "✓ a number expression nested 100,000 deep is an error at its line, and the rest of the ledger loads (w31-routine/293)",
  );
}
