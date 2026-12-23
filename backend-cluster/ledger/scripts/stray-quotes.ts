/**
 * A `"` stock's lexer reads inside an invalid token, on the live engine
 * through the real services (w31-routine/266). Beancount 3.2.3's lexer opens a string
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
import { quoteOpenAcross } from "@/foundation/rustledger/stray-quotes";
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

/**
 * Whether every syntax error the raw engine raises over `files` is in its own
 * words (`parse error: …`), not stock's `Invalid token: …`.
 */
const engineWords = (
  mod: Awaited<ReturnType<typeof loadRustledger>>,
  files: Record<string, string>,
): boolean => {
  const { errors } = mod.parseMultiFile(files, "main.bean");
  return (
    errors.length > 0 &&
    errors.every((error) => error.message.startsWith("parse error"))
  );
};

const invalid = (line: number, token: string) =>
  [line, `Invalid token: '${token}'`] as const;

/** w31-routine/282's QA ledger: its last line a note whose quote nothing closes. */
const UNCLOSED = `${BEFORE}2026-08-30 note Assets:Cash "qa-20261203-r4 called the bank about the fee\n`;
/** The note's append, from line 12, and its control with no quote. */
const TEA = [
  '2026-08-31 * "qa-20261203-r4 Tea House" "Tea"',
  "  Expenses:Food:Coffee   3.00 USD",
  "  Assets:Cash",
  "",
].join("\n");
const BALANCE = "2026-08-31 balance Assets:Cash  49.75 USD\n";

export async function verifyStrayQuotes(): Promise<void> {
  // Since 0.25 the raw engine reads `Monitor"` as one invalid token and
  // books the coffee below it, as stock does, but in its own words
  // (`parse error: unexpected input: invalid token …`, w6/m14). Once it says
  // stock's `Invalid token: …`, delete stray-quotes.ts,
  // withoutStrayQuoteDirectives and the masked reads.
  const mod = await loadRustledger();
  const rawFiles = { "main.bean": `${BEFORE}\n${APPENDED}` };
  const raw = mod.Ledger.fromFiles(rawFiles, "main.bean");
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    [rawNarrations.includes("Coffee"), engineWords(mod, rawFiles)],
    [true, true],
    "the raw engine says stock's words for a quote inside an invalid token now, or loses the entry after it again; check it gives stock's errors, then drop the w31-routine/266 workaround (w6/m14)",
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
    "a quote stock reads inside an invalid token is that token's error, and only its directive leaves the balances (w31-routine/266)",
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
    "the engine keeps every directive after a stray quote, and none that holds one (w31-routine/266)",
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
    "the note's append previews stock's invalid token alone (w31-routine/266)",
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
    "✓ a quote stock reads inside an invalid token is that token's error, and every directive after it is read (w31-routine/266)",
  );

  // w31-routine/282: written below a quote nothing closes, the entry's first quote
  // closes it. The engine reads none of the entry, as stock does, and the
  // error lands on the entry's line: the writes name the note's line instead.
  const swallowedBy = async (appended: string) => {
    const written = `${UNCLOSED}\n${appended}`;
    const overlays = [
      { path: "main.bean", content: Buffer.from(written).toString("base64") },
    ];
    const swallow = committingRepo({ "main.bean": UNCLOSED });
    const data = new LedgerDataService(swallow.factory as never, {} as never);
    const ledger = { ledgerId: "synthetic/unclosed-quote", userId: undefined };
    const projection = await projectNewLedgerErrors(
      await data.checkProjectedErrors({ ...ledger, overlays }),
      () => data.getErrors(ledger),
    );
    const [id] = await data.projectedEntryIds({
      ...ledger,
      overlays,
      ranges: [
        {
          file: "main.bean",
          startLine: 11,
          lineCount: appended.trimEnd().split("\n").length,
        },
      ],
    });
    const quote = quoteOpenAcross(written, UNCLOSED.length);
    return {
      read: id !== null,
      before: projection.errorsBefore,
      newErrors: projection.newErrors.map((error) => [
        error.source?.lineno,
        error.message,
      ]),
      quoteLine:
        quote === undefined ? null : written.slice(0, quote).split("\n").length,
    };
  };
  deepStrictEqual(
    await swallowedBy(TEA),
    {
      read: false,
      before: 7,
      newErrors: [
        invalid(12, "qa-20261203-r4"),
        invalid(12, "Tea"),
        invalid(12, 'House"'),
      ],
      quoteLine: 10,
    },
    "an entry below a quote nothing closes is the string's text, its words the errors; the quote is line 10 (w31-routine/282)",
  );
  deepStrictEqual(
    await swallowedBy(BALANCE),
    { read: true, before: 7, newErrors: [], quoteLine: null },
    "an entry with no quote below the note is read, and no quote opens across it (w31-routine/282)",
  );
  console.log(
    "✓ an entry below a quote nothing closes is never read, and the quote is found where it opens (w31-routine/282)",
  );
}

/** w31-routine/299's ledger before the append, `Assets:Cash` at 49.75 USD. */
const BEFORE_TEXT_LINE = [
  "2026-01-01 open Assets:Cash USD",
  "2026-01-01 open Liabilities:CreditCard:Visa USD",
  "2026-01-01 open Expenses:Entertainment:Streaming USD",
  "2026-01-01 open Expenses:Food:Groceries USD",
  "2026-01-01 open Equity:Opening",
  "",
  '2026-01-02 * "fund"',
  "  Assets:Cash  49.75 USD",
  "  Equity:Opening",
  "",
].join("\n");
/** The note's append, from line 11: a line of text with a quote between two entries. */
const TEXT_LINE_APPENDED = [
  '2026-08-30 * "Costco" "qa-20261203-r14 monitor"',
  "  Liabilities:CreditCard:Visa       -10.00 USD",
  "  Expenses:Entertainment:Streaming   10.00 USD",
  "",
  'Returned the 27" monitor, refund pending',
  "",
  '2026-08-31 * "Bakery" "qa-20261203-r14 bread"',
  "  Assets:Cash                -3.00 USD",
  "  Expenses:Food:Groceries     3.00 USD",
  "",
  '2026-09-01 * "Market" "qa-20261203-r14 apples"',
  "  Assets:Cash                -2.00 USD",
  "  Expenses:Food:Groceries     2.00 USD",
  "",
  "2026-09-02 balance Assets:Cash  47.75 USD",
  "",
].join("\n");

/**
 * A quote on a line of text, on the live engine through the real services
 * (w31-routine/299). Stock's parser refuses the line's first token and drops the
 * tokens after it, the string its quote opens with them; that string runs to
 * the next `"`, the Bakery header's, so stock drops that entry and books the
 * Market and the balance after it. The engine was handed the opening quote
 * with the closing one blank, so its string ran on and lost every later
 * entry. The errors and balance are stock 3.2.3's `bean-check` on the same
 * text, at its lines.
 */
export async function verifyTextLineQuotes(): Promise<void> {
  const ledger = `${BEFORE_TEXT_LINE}\n${TEXT_LINE_APPENDED}`;
  // Since 0.25 the raw engine books the Market, as stock does, but in its
  // own words (w6/m14). Once it says stock's, drop the w31-routine/299
  // runaway reading.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles({ "main.bean": ledger }, "main.bean");
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    [
      rawNarrations.includes("qa-20261203-r14 apples"),
      engineWords(mod, { "main.bean": ledger }),
    ],
    [true, true],
    "the raw engine says stock's words for a line of text's string now, or loses the entry after it again; check it gives stock's errors, then drop the w31-routine/299 reading (w6/m14)",
  );

  const read = await surfaces("text-line-quote", ledger);
  deepStrictEqual(
    { errors: read.errors, balances: read.balances },
    {
      errors: [
        invalid(15, "Returned"),
        invalid(15, "the"),
        invalid(17, 'Bakery"'),
      ],
      balances: [["Assets:Cash", units("47.75", "USD")]],
    },
    "a line of text's quote drops the entry its string runs into, and the balance after it passes (w31-routine/299)",
  );
  const { directives } = await parseLedgerFiles(
    { "main.bean": ledger },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "transaction" || directive.type === "balance"
        ? [directive.type === "balance" ? "balance" : directive.narration]
        : [],
    ),
    ["fund", "qa-20261203-r14 monitor", "qa-20261203-r14 apples", "balance"],
    "the engine books the Costco, the Market and the balance, and not the Bakery (w31-routine/299)",
  );

  // The write preview (updateLedgerFiles' and the file PUT's dry run) diffs
  // this error list: it shows stock's three, not the engine's parse error.
  const { factory } = committingRepo({ "main.bean": BEFORE_TEXT_LINE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/text-line-quote", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        { path: "main.bean", content: Buffer.from(ledger).toString("base64") },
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
    [
      0,
      [
        invalid(15, "Returned"),
        invalid(15, "the"),
        invalid(17, 'Bakery"'),
      ],
    ],
    "the append previews stock's three errors (w31-routine/299)",
  );
  console.log(
    "✓ a line of text's quote opens a string that drops only the entry it runs into (w31-routine/299)",
  );
}

/** w31-routine/301's append, from line 11: a narration that runs on, in a transaction stock reads past `old`. */
const RECOVERED_APPENDED = [
  '2026-08-29 * "Costco" "monitor"',
  "  Liabilities:CreditCard:Visa       -10.00 USD",
  "  Expenses:Entertainment:Streaming   10.00 USD",
  "",
  'old 2026-08-30 * "Cafe" "Latte',
  "  Assets:Cash                -4.50 USD",
  "  Expenses:Food:Groceries     4.50 USD",
  "",
  '2026-08-31 * "Bakery" "bread"',
  "  Assets:Cash                -3.00 USD",
  "  Expenses:Food:Groceries     3.00 USD",
  "",
  '2026-09-01 * "Market" "apples"',
  "  Assets:Cash                -2.00 USD",
  "  Expenses:Food:Groceries     2.00 USD",
  "",
  "2026-09-02 balance Assets:Cash  47.75 USD",
  "",
].join("\n");

/**
 * A string in a declaration stock's parser reads past a refused word, on the
 * live engine through the real services (w31-routine/301). Stock reads the Cafe past
 * `old` (w31-routine/285), and its narration runs to the next `"`, the Bakery
 * header's, where the closing quote lands in `Bakery"`: it drops both and
 * books the Market and the balance after them. The engine was handed the
 * Cafe from its date with that closing quote blank, so its string ran on and
 * lost every later entry. The errors and balance are stock 3.2.3's
 * `bean-check` on the same text, at its lines.
 */
export async function verifyRecoveredRunOnQuotes(): Promise<void> {
  const ledger = `${BEFORE_TEXT_LINE}\n${RECOVERED_APPENDED}`;
  // Since 0.25 the raw engine books the Market, but the Bakery too, which
  // stock drops with the Cafe whose narration runs into it (w6/m14). Once it
  // drops the Bakery, drop the w31-routine/301 reading.
  const mod = await loadRustledger();
  const raw = mod.Ledger.fromFiles(
    { "main.bean": ledger.replace("old 2026-08-30", "2026-08-30    ") },
    "main.bean",
  );
  const rawNarrations = raw
    .getDirectives()
    .flatMap((directive: DirectiveJson) =>
      directive.type === "transaction" ? [directive.narration] : [],
    );
  raw.free();
  deepStrictEqual(
    [rawNarrations.includes("apples"), rawNarrations.includes("bread")],
    [true, true],
    "the raw engine drops the entry a run-on narration runs into now, or loses the one after it again; check it gives stock's errors, then drop the w31-routine/301 reading (w6/m14)",
  );

  const read = await surfaces("recovered-run-on", ledger);
  deepStrictEqual(
    { errors: read.errors, balances: read.balances },
    {
      errors: [invalid(15, "old"), invalid(19, 'Bakery"')],
      balances: [["Assets:Cash", units("47.75", "USD")]],
    },
    "a run-on narration read past `old` drops the entry its string runs into, and the balance after it passes (w31-routine/301)",
  );
  const { directives } = await parseLedgerFiles(
    { "main.bean": ledger },
    "main.bean",
    { today: "2099-01-01" },
  );
  deepStrictEqual(
    directives.flatMap((directive) =>
      directive.type === "transaction" || directive.type === "balance"
        ? [directive.type === "balance" ? "balance" : directive.narration]
        : [],
    ),
    ["fund", "monitor", "apples", "balance"],
    "the engine books the Costco, the Market and the balance, and not the Cafe or the Bakery (w31-routine/301)",
  );

  // The write preview (updateLedgerFiles' and the file PUT's dry run).
  const { factory } = committingRepo({ "main.bean": BEFORE_TEXT_LINE });
  const service = new LedgerDataService(factory as never, {} as never);
  const params = { ledgerId: "synthetic/recovered-run-on", userId: undefined };
  const projected = await projectNewLedgerErrors(
    await service.checkProjectedErrors({
      ...params,
      overlays: [
        { path: "main.bean", content: Buffer.from(ledger).toString("base64") },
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
    [0, [invalid(15, "old"), invalid(19, 'Bakery"')]],
    "the append previews stock's two errors (w31-routine/301)",
  );
  console.log(
    "✓ a run-on narration read past a refused word drops only the entry its string runs into (w31-routine/301)",
  );
}
