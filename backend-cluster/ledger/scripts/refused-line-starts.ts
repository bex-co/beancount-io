/**
 * A column-0 line of text under an entry, on the live engine through the real
 * services (w31-routine/270). Beancount 3.2.3's lexer refuses a word such as
 * `remember` that starts a line, and its parser, which still needed that
 * token to tell whether the entry above went on, drops the entry with it:
 * `bean-check`, `bea check` and Fava leave the coffee below out of every
 * balance, so the balance after it fails. rustledger 0.24.0 skipped the line
 * (`parse error: unexpected input`) and kept the coffee.
 *
 * The errors and balances below are stock `bean-check` and `bean-query`'s on
 * the same text, at stock's lines; the service keeps the engine's words for a
 * failed balance and an account never opened.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import { projectNewLedgerErrors } from "@/features/ledger/utils/new-ledger-errors";
import { surfaces, units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";

/** The note's QA ledger, cut to what its repros read: `Assets:Cash` is 49.75 USD. */
const FUNDED = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
];
const COFFEE = [
  '2026-08-30 * "Coffee qa-20261202-r22"',
  "  Assets:Cash                 -4.50 USD",
  "  Expenses:Food:Coffee         4.50 USD",
];
const RECEIPT = "remember to ask for a receipt";
const BALANCE = ["", "2026-09-01 balance Assets:Cash  45.25 USD", ""];
const ledger = (...lines: string[]) => [...FUNDED, ...lines].join("\n");

/** Repro A from line 9: the coffee, the line of text, then the balance. */
const REPRO_A = ledger(...COFFEE, RECEIPT, ...BALANCE);
/** Its control: a blank line between the coffee and the text. */
const CONTROL_A0 = ledger(...COFFEE, "", RECEIPT, ...BALANCE);
/** Repro B from line 9: an `open` above the text, a top-up into it below. */
const REPRO_B = ledger(
  "2026-08-30 open Assets:Wallet USD",
  "remember to fund it",
  '2026-08-31 * "Wallet top-up qa-20261202-r22"',
  "  Assets:Wallet                10.00 USD",
  "  Assets:Cash                 -10.00 USD",
  "",
);
/** Repro C from line 9: a `balance` above the text. */
const REPRO_C = ledger(
  "2026-08-30 balance Assets:Cash  40.00 USD",
  "remember to recount",
  "",
);
/**
 * w31-routine/344's repro from line 9: a coffee with a posting stock refuses, which
 * only the engine reports, the text straight under it.
 */
const REFUSED_COFFEE = (posting: string) => [
  '2026-08-31 * "qa-20261204-r23" "qa-20261204-r23 coffee"',
  `  Expenses:Food:Coffee  ${posting}`,
  "  Assets:Cash",
];
const REPRO_D = ledger(...REFUSED_COFFEE("4.50 USD 2.00"), RECEIPT, ...BALANCE);

const invalid = (line: number, ...tokens: string[]) =>
  tokens.map((token) => [line, `Invalid token: '${token}'`]);
const RECEIPT_TOKENS = ["remember", "to", "ask", "for", "a", "receipt"];
const byLine = (errors: Array<Array<unknown>>) =>
  [...errors].sort(
    (a, b) =>
      Number(a[0]) - Number(b[0]) || String(a[1]).localeCompare(String(b[1])),
  );

export async function verifyDirectivesAboveRefusedLines(): Promise<void> {
  // The raw engine still keeps the coffee above the line it refuses, so the
  // balance stock fails passes. Once it drops the directive as stock does,
  // delete `withoutDirectivesAboveRefusedLines` from `parseableFiles`.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": REPRO_A }, "main.bean");
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    rawNarrations,
    ["fund", "Coffee qa-20261202-r22"],
    "the raw engine drops the directive above a column-0 line it refuses now; check it reads as stock does, then drop the w31-routine/270 step",
  );

  const a = await surfaces("refused-line-a", REPRO_A);
  deepStrictEqual(
    { errors: byLine(a.errors), balances: a.balances },
    {
      errors: byLine([
        ...invalid(12, ...RECEIPT_TOKENS),
        [
          14,
          "Balance failed for Assets:Cash: expected 45.25 USD, got 49.75 USD",
        ],
      ]),
      balances: [["Assets:Cash", units("49.75", "USD")]],
    },
    "repro A: stock's invalid tokens, the coffee left out, and the balance failing (w31-routine/270)",
  );
  const a0 = await surfaces("refused-line-a0", CONTROL_A0);
  deepStrictEqual(
    { errors: byLine(a0.errors), balances: a0.balances },
    {
      errors: byLine(invalid(13, ...RECEIPT_TOKENS)),
      balances: [["Assets:Cash", units("45.25", "USD")]],
    },
    "control A0: after a blank line the coffee books and only the tokens are refused (w31-routine/270)",
  );

  const b = await surfaces("refused-line-b", REPRO_B);
  deepStrictEqual(
    byLine(b.errors),
    byLine([
      ...invalid(10, "remember", "to", "fund", "it"),
      [11, "Account Assets:Wallet was never opened"],
    ]),
    "repro B: the open above the line is dropped, so the top-up names an account never opened (w31-routine/270)",
  );
  const { directives } = await parseLedgerFiles(
    { "main.bean": REPRO_B },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "open" ? [directive.account] : [],
    ),
    ["Assets:Cash", "Expenses:Food:Coffee", "Equity:Opening"],
    "repro B: the engine is handed no open above the line (w31-routine/270)",
  );

  const c = await surfaces("refused-line-c", REPRO_C);
  deepStrictEqual(
    byLine(c.errors),
    byLine(invalid(10, "remember", "to", "recount")),
    "repro C: the balance above the line is dropped, so it is never checked (w31-routine/270)",
  );

  // The coffee's own error, which only the engine reports, is read from it
  // alone, as stock reports it before the line below drops the coffee
  // (w31-routine/344); an unclosed `{` too, a line above stock's `unexpected EOL`
  // as without the line below.
  const TRAILING = "parse error: unexpected trailing tokens after posting amount";
  const FAILED: [number, string] = [
    14,
    "Balance failed for Assets:Cash: expected 45.25 USD, got 49.75 USD",
  ];
  const d = await surfaces("refused-line-d", REPRO_D);
  deepStrictEqual(
    { errors: byLine(d.errors), balances: d.balances },
    {
      errors: byLine([
        [10, TRAILING],
        ...invalid(12, ...RECEIPT_TOKENS),
        FAILED,
      ]),
      balances: [["Assets:Cash", units("49.75", "USD")]],
    },
    "repro D: the coffee's posting error, the line's invalid tokens, the coffee left out (w31-routine/344)",
  );
  const unclosed = await surfaces(
    "refused-line-d-cost",
    ledger(...REFUSED_COFFEE("4.50 USD {"), RECEIPT, ...BALANCE),
  );
  deepStrictEqual(
    byLine(unclosed.errors),
    byLine([
      [10, "parse error: unclosed cost specification: missing '}'"],
      ...invalid(12, ...RECEIPT_TOKENS),
      FAILED,
    ]),
    "repro D with an unclosed cost: its error stands as without the line below (w31-routine/344)",
  );
  const d0 = await surfaces(
    "refused-line-d0",
    ledger(...REFUSED_COFFEE("4.50 USD 2.00"), ...BALANCE),
  );
  deepStrictEqual(
    byLine(d0.errors),
    byLine([[10, TRAILING], [13, FAILED[1]]]),
    "control D0: the coffee's error with no line below it (w31-routine/344)",
  );

  // Every write preview (updateLedgerFiles' dry run on MCP and REST,
  // GraphQL's updateLedgerFile) diffs this error list, the balance's with
  // its residual (w31-routine/422).
  const PREVIEWED: [number, string] = [FAILED[0], `${FAILED[1]} (4.50 too much)`];
  const { factory } = committingRepo({ "main.bean": ledger("") });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/refused-line", userId: undefined };
  const preview = async (content: string) =>
    byLine(
      (
        await projectNewLedgerErrors(
          await service.checkProjectedErrors({
            ...params,
            overlays: [
              {
                path: "main.bean",
                content: Buffer.from(content).toString("base64"),
              },
            ],
          }),
          () => service.getErrors(params),
        )
      ).newErrors.map((error) => [error.source?.lineno, error.message]),
    );
  deepStrictEqual(
    await preview(REPRO_A),
    byLine([...invalid(12, ...RECEIPT_TOKENS), PREVIEWED]),
    "repro A's dry run previews stock's seven errors (w31-routine/270)",
  );
  deepStrictEqual(
    await preview(REPRO_D),
    byLine([[10, TRAILING], ...invalid(12, ...RECEIPT_TOKENS), PREVIEWED]),
    "repro D's dry run previews the coffee's error with the line's (w31-routine/344)",
  );
  console.log(
    "✓ a column-0 line whose first token stock's lexer refuses drops the entry above it and reads stock's errors, the entry's own first error with them (w31-routine/270, w31-routine/344)",
  );
}
