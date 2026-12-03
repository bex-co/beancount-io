/**
 * A `"` stock's lexer reads inside an invalid token, on the live engine
 * through the real services (w31/266). Beancount 3.2.3's lexer opens a string
 * only where a token starts and the string closes, so after `"Dell 27"`,
 * `Monitor"` is one `Invalid token: 'Monitor"'`: `bean-check`, `bea check` and
 * Fava drop that transaction and book everything after it. rustledger 0.24.0
 * opened a string at the quote that ran to the next `"` in the file, so each
 * later transaction was `parse error: unexpected input` and lost, every later
 * balance was wrong, and each later `balance` assertion failed.
 *
 * The errors, transactions and balances below are stock `bean-check`'s on the
 * same text, at stock's lines: a quote after a word, after `$`, in metadata,
 * in a `note`, an `event`, an `option` and after a posting's amount, the
 * even-count control, and a string that a `\` ends its line in, after which
 * `true` and `2026-02-30` inside narrations raise nothing.
 *
 * Run by `verify-rustledger.ts` (live engine; not a jest test).
 */
import { deepStrictEqual } from "node:assert";
import type { DirectiveJson } from "@rustledger/wasm";
import { parseLedgerFiles } from "@/foundation/rustledger/engine";
import { loadRustledger } from "@/foundation/rustledger/loader";
import { LedgerDataService } from "@/features/ledger/service/ledger-data-service";
import {
  projectNewLedgerErrors,
  refuseProjectedErrors,
} from "@/features/ledger/utils/new-ledger-errors";
import { surfaces, units } from "./bare-total-cost-sale";
import { committingRepo } from "./entry-move";

const LEDGER = [
  'option "title" "Joe"s Books"',
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Expenses:Food",
  "2026-01-01 open Expenses:Home",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  100.00 USD",
  "  Equity:Opening",
  "",
  '2026-08-30 * "BESTBUY" "Dell 27" Monitor"',
  "  Assets:Cash  -199.00 USD",
  "  Expenses:Home  199.00 USD",
  "",
  '2026-08-31 * "BLUE BOTTLE" "Coffee"',
  "  Assets:Cash  -4.50 USD",
  "  Expenses:Food  4.50 USD",
  "",
  "2026-09-01 balance Assets:Cash  95.50 USD",
  "",
  '2026-09-02 * "Store" $5"',
  "  Assets:Cash  -5.00 USD",
  "  Expenses:Home  5.00 USD",
  "",
  '2026-09-02 * "Store" "Monitor"',
  '  memo: "Dell 27" Monitor"',
  "  Assets:Cash  -199.00 USD",
  "  Expenses:Home  199.00 USD",
  "",
  '2026-09-02 note Assets:Cash "bought a 27" monitor"',
  "",
  '2026-09-02 event "location" "Joe"s place"',
  "",
  '2026-09-02 * "Store" "Monitor"',
  '  Assets:Cash  -20.00 USD Monitor"',
  "  Expenses:Home  20.00 USD",
  "",
  '2026-09-03 * "Cinema" "Movie "Up" tickets"',
  "  Assets:Cash  -12.00 USD",
  "  Expenses:Home  12.00 USD",
  "",
  '2026-09-03 * "Shop" "first line \\',
  'second line"',
  "  Assets:Cash  -1.00 USD",
  "  Expenses:Food  1.00 USD",
  "",
  '2026-09-04 * "Landlord" "rent, paid: true"',
  "  Assets:Cash  -10.00 USD",
  "  Expenses:Home  10.00 USD",
  "",
  '2026-09-04 * "Landlord" "rent for 2026-02-30 period"',
  "  Assets:Cash  -10.00 USD",
  "  Expenses:Home  10.00 USD",
  "",
  "2026-09-05 balance Assets:Cash  75.50 USD",
  "",
].join("\n");

/** The note's QA ledger before the append, `Assets:Cash` at 49.75 USD. */
const BEFORE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Liabilities:CreditCard:Visa USD",
  "2026-01-01 open Expenses:Entertainment:Streaming",
  "2026-01-01 open Expenses:Food:Coffee",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");
/** The note's append, from line 11. */
const APPENDED = [
  '2026-08-30 * "qa-20261202-r18 BESTBUY" "Dell 27" Monitor"',
  "  Liabilities:CreditCard:Visa   -199.00 USD",
  "  Expenses:Entertainment:Streaming 199.00 USD",
  "",
  '2026-08-31 * "qa-20261202-r18 BLUE BOTTLE" "Coffee"',
  "  Assets:Cash                 -4.50 USD",
  "  Expenses:Food:Coffee         4.50 USD",
  "",
  "2026-09-01 balance Assets:Cash  45.25 USD",
  "",
].join("\n");

const invalid = (line: number, token: string) =>
  [line, `Invalid token: '${token}'`] as const;

export async function verifyStrayQuotes(): Promise<void> {
  // The raw engine still opens a string at `Monitor"` and loses the coffee
  // below it. Once it reads the quote as stock does, delete stray-quotes.ts,
  // withoutStrayQuoteDirectives and the masked reads.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": `${BEFORE}\n${APPENDED}` },
    "main.bean",
  );
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    rawNarrations.includes("Coffee"),
    false,
    "the raw engine reads a quote inside an invalid token as stock does now; check it gives stock's errors, then drop the w31/266 workaround",
  );

  const read = await surfaces("stray-quotes", LEDGER);
  deepStrictEqual(
    {
      errors: [...read.errors].sort(
        (a, b) =>
          Number(a[0]) - Number(b[0]) || String(a[1]).localeCompare(String(b[1])),
      ),
      balances: read.balances,
    },
    {
      errors: [
        invalid(1, 'Books"'),
        invalid(1, "s"),
        invalid(11, 'Monitor"'),
        invalid(21, '$5"'),
        invalid(26, 'Monitor"'),
        invalid(30, 'monitor"'),
        invalid(32, 'place"'),
        invalid(32, "s"),
        invalid(35, 'Monitor"'),
        invalid(38, 'tickets"'),
        invalid(38, 'Up"'),
        invalid(42, '"first'),
        invalid(42, "\\"),
        invalid(42, "line"),
        invalid(43, 'line"'),
        invalid(43, "second"),
      ],
      balances: [["Assets:Cash", units("75.50", "USD")]],
    },
    "a quote stock reads inside an invalid token is that token's error, and only its directive leaves the balances (w31/266)",
  );

  const { directives } = await parseLedgerFiles(
    { "main.bean": LEDGER },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "transaction"
        ? [directive.narration]
        : directive.type === "note" || directive.type === "event"
          ? [directive.type]
          : [],
    ),
    ["fund", "Coffee", "rent, paid: true", "rent for 2026-02-30 period"],
    "the engine keeps every directive after a stray quote, and none that holds one (w31/266)",
  );

  // Every write preview and gate (appendLedgerText, updateLedgerFiles, REST
  // and GraphQL) diffs this error list: the note's append previews stock's
  // one error, and the coffee and the balance read clean.
  const { factory } = committingRepo({ "main.bean": BEFORE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/stray-quotes", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        {
          path: "main.bean",
          content: Buffer.from(`${BEFORE}\n${APPENDED}`).toString("base64"),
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
        error.message,
      ]),
    ],
    [0, [invalid(11, 'Monitor"')]],
    "the note's append previews stock's invalid token alone (w31/266)",
  );
  let refusal = "";
  try {
    refuseProjectedErrors(projected, "add");
  } catch (error) {
    refusal = (error as Error).message;
  }
  deepStrictEqual(
    refusal.includes("would introduce 1 new bean-check error"),
    true,
    `the append is refused without allowInvalid (got ${refusal})`,
  );
  console.log(
    "✓ a quote stock reads inside an invalid token is that token's error, and every directive after it is read (w31/266)",
  );
}
