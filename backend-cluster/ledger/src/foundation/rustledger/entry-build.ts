import type { DirectiveJson, TypedValueJson } from "@rustledger/wasm";
import BigNumber from "bignumber.js";
import type {
  CustomValueInput,
  LedgerEntryInput,
} from "@/foundation/ledger-api-types/ledger-entry-input";
import { directiveToText } from "@/foundation/rustledger/journal-serialize";
import { BadUserInputError } from "@/shared/errors";

/**
 * Render a structured `LedgerEntryInput` to the exact beancount text the Python
 * ledger service's `entries.addBulkEntries` would append — parity for
 * `fava.beans.create.*` → `fava.file.format_entries`.
 *
 * The Python path builds a beancount directive per input (`build_directive` in
 * `server/app/api/entries.py`) and serializes each with
 * `fava.file.format_entries`, which is `fava.beans.str.to_string(entry) + "\n"`
 * per directive. `to_string` in turn runs beancount's `EntryPrinter`
 * (`beancount.parser.printer.format_entry`, prefix `"  "`) and then
 * `fava.core.misc.align` to currency column 61, with a trailing per-line
 * rstrip. A ledger that sets Fava's `currency-column` or `indent` is aligned
 * to that column and indented that deep instead, as Fava's own `insert_entry`
 * does (see `entryInputToText`).
 *
 * Rather than re-port that printer + align pipeline, this module maps the input
 * onto the equivalent rustledger `DirectiveJson` shape and delegates the render
 * to the sibling, golden-validated `directiveToText` (which is a faithful port
 * of `to_string(entry, currency_column, indent)`), then appends the single `"\n"` that
 * `format_entries` adds after each entry. The result is byte-identical to
 * `format_entries([directive])` for one directive — verified in the test against
 * golden output captured from the real Python `fava.file.format_entries`.
 *
 * Number formatting: freshly built directives carry no ledger-wide
 * `DisplayContext`, so beancount's `DEFAULT_DISPLAY_CONTEXT` renders each number
 * as its own source string (no thousands separators, no re-scaling to a
 * ledger-common precision). Ordinary decimal source (including trailing scale
 * like `1.2300`) is emitted verbatim. Scientific notation from JS
 * `Number#toString` / wire numbers (`1e-8`) is expanded to an ordinary decimal
 * with the places the Decimal holds (`1.0E-7` → `0.00000010`) via BigNumber so
 * rustledger-WASM can parse the generated text — matching Python Decimal →
 * `format_entries` behavior.
 */

// --- input → DirectiveJson mapping ---------------------------------------

/**
 * The numbers a structured write accepts: an optional sign, digits with an
 * optional fraction, and an optional exponent `toBeancountNumber` expands.
 * Bank spellings (`(12.50)`, `-1,234.56`, `$4.50`) are the client's to
 * normalize; written as typed they would break the ledger file.
 */
const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** The engine's Decimal holds 28 digits: more is an error, or a changed value. */
const MAX_DECIMAL_DIGITS = 28;

/**
 * Whether the number fits the engine's 28 digits, as it will be written. At 29
 * or more it raises `P0012` on the posting, which a client saw as "multiple
 * postings with missing amounts", and a fraction past 28 places is cut off
 * (`0.000…1` became `0`) (w21/997).
 */
function fitsEngineDecimal(raw: string): boolean {
  const exponent = /[eE]([+-]?\d+)$/.exec(raw);
  if (exponent && Math.abs(Number(exponent[1])) > 100) return false;
  const match = /^[+-]?(\d*)(?:\.(\d*))?$/.exec(toBeancountNumber(raw));
  if (!match) return false;
  const whole = match[1].replace(/^0+/, "");
  const fraction = match[2] ?? "";
  return (
    whole.length + fraction.length <= MAX_DECIMAL_DIGITS &&
    fraction.length <= MAX_DECIMAL_DIGITS
  );
}

/**
 * `DECIMAL_NUMBER` in words, stated after a refused number's colon: no input
 * schema carries the pattern, to spare the MCP listing's bytes
 * (w23-routine/033), so the refusal is where a caller learns it
 * (w31-routine/457). Stock Beancount 3.2.3 reads more in a file: `1,234.56`
 * grouped in threes, arithmetic such as `(1+2)*3`, and `(12.50)` as 12.50.
 * A structured number takes none of those.
 */
const NUMBER_RULE =
  "a number in a structured entry is digits with an optional leading `-` or `+` and an optional `.` fraction, as in 1234.56 or -12.50, with no currency, space or `_`; unlike a Beancount file, it takes no thousands separator, parentheses or arithmetic";

/**
 * Commas grouping the digits in threes, which stock's lexer reads as the
 * digits alone (`stockReadsCommas`). Only a fraction after them or a second
 * comma shows they are not a decimal mark: `1,000` could be either, so it
 * gets the rule alone, as `0,01` and `1.234,56` do.
 */
const GROUPED_THOUSANDS = /^([+-]?)([1-9]\d{0,2}(?:,\d{3})+)(\.\d*)?$/;

/**
 * The plain decimal a bank or receipt spelling names, when it names one
 * unambiguously: U+2212 `−` for `-`, a currency symbol beside the digits, and
 * thousands separators that cannot be a decimal mark.
 */
function plainDecimalSpelling(value: string): string | undefined {
  const text = value
    .replace(/\u2212/g, "-")
    .replace(/^([+-]?)[$€£¥]|[$€£¥]$/, "$1");
  const grouped = GROUPED_THOUSANDS.exec(text);
  const plain =
    grouped && (grouped[3] !== undefined || grouped[2].split(",").length > 2)
      ? `${grouped[1]}${grouped[2].replace(/,/g, "")}${grouped[3] ?? ""}`
      : text;
  return plain !== value && DECIMAL_NUMBER.test(plain) ? plain : undefined;
}

/**
 * The rewrite a refused number's rule opens with, if it names one. A bank
 * writes a negative amount in parentheses, while Beancount's syntax reads them
 * as grouping, so `(12.50)` is offered both ways.
 */
function decimalRewrite(value: unknown): string {
  if (typeof value !== "string") return "";
  const parenthesized = /^\((.*)\)$/s.exec(value);
  if (!parenthesized) {
    const plain = plainDecimalSpelling(value);
    return plain ? `write it as ${plain}; ` : "";
  }
  const inner = DECIMAL_NUMBER.test(parenthesized[1])
    ? parenthesized[1]
    : plainDecimalSpelling(parenthesized[1]);
  return inner && !/^[+-]/.test(inner)
    ? `write it as -${inner} if the parentheses mark a negative amount, as on a bank statement, or as ${inner} if they only group it, as Beancount's syntax reads them; `
    : "";
}

/**
 * Why an amount cannot be written, or `null` when it can. A number past the
 * engine's digits is a decimal number all the same, so it says so: the
 * refusal used to call 29 nines "not a decimal number" (w2/129). Any other
 * refusal states the rule after its colon, with the rewrite first when the
 * value spells a plain decimal another way (w31-routine/457).
 */
export function decimalNumberRefusal(value: unknown): string | null {
  const raw =
    typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : typeof value === "string" && DECIMAL_NUMBER.test(value)
        ? value
        : null;
  if (raw === null)
    return `is not a decimal number: ${decimalRewrite(value)}${NUMBER_RULE}`;
  return fitsEngineDecimal(raw)
    ? null
    : `has more than ${MAX_DECIMAL_DIGITS} significant digits`;
}

/**
 * Beancount source rejects scientific notation and a bare leading `.`. Keep
 * ordinary decimals (including trailing zeros) byte-identical; expand only
 * finite exponent forms, and write `.5` as `0.5`, which the decimal check
 * accepts and the lexer could not read (w23-routine/043). An exponent form
 * keeps the places Python's `Decimal` gives it, the mantissa's fraction digits
 * less the exponent: `1.0E-7`, which `str(Decimal("0.00000010"))` spells, is
 * `0.00000010`, not `0.0000001`, because a balance's tolerance and a
 * currency's display precision come from those places (w31-routine/655).
 */
function toBeancountNumber(value: string | number): string {
  const raw = (typeof value === "number" ? String(value) : value).replace(
    /^([+-]?)\./,
    "$10.",
  );
  const [mantissa, exponent] = raw.split(/[eE]/);
  if (exponent === undefined) return raw;
  const amount = new BigNumber(raw);
  if (!amount.isFinite()) return raw;
  const fraction = mantissa.split(".")[1] ?? "";
  return amount.toFixed(Math.max(0, fraction.length - Number(exponent)));
}

/**
 * Map a wire custom value onto the engine's `TypedValueJson`. The wire tags by
 * `kind` and the engine by `type`, and the two name things differently — the
 * wire's `text` is the engine's quoted `string`, and the wire's flat `amount`
 * (`number` + `currency` siblings) nests under `value` here. Numbers are
 * normalized through `toBeancountNumber` like every other numeric mapping.
 */
function toTypedValue(value: CustomValueInput): TypedValueJson {
  switch (value.kind) {
    case "account":
      return { type: "account", value: value.value };
    case "text":
      return { type: "string", value: value.value };
    case "number":
      return { type: "number", value: toBeancountNumber(value.value) };
    case "amount":
      return {
        type: "amount",
        value: {
          number: toBeancountNumber(value.number),
          currency: value.currency,
        },
      };
  }
}

/** A directive's or posting's own metadata, when the caller sent any (w23-routine/m43). */
const metaOf = (entry: { meta?: Record<string, string> }) =>
  entry.meta ? { meta: { ...entry.meta } } : {};

/**
 * Meta on the transaction input is `Record<string, string>`; beancount renders
 * each value as a quoted string via `write_metadata`. rustledger's
 * `MetaValueJson` string arm carries the same, so a plain copy is faithful.
 */
function toDirective(input: LedgerEntryInput): DirectiveJson {
  switch (input.type) {
    case "transaction": {
      const { entry } = input;
      // Posting tags/links have no beancount slot: the grammar puts
      // `#tag`/`^link` on transaction headers (and note/document lines),
      // never on postings, so rendering them there commits stock-invalid
      // bytes the backend checker waves through (w23-routine/171). Refuse them
      // here, at the trust boundary every typed path funnels through —
      // backend-v2 refuses earlier with the same message, on every
      // surface at once. Empty lists are a no-op and pass.
      entry.postings.forEach((posting, postingIndex) => {
        if (posting.tags !== undefined && posting.tags.length > 0) {
          throw new BadUserInputError(
            `postings[${postingIndex}].tags refused; beancount postings have no tag slot, put tags on the transaction instead`,
          );
        }
        if (posting.links !== undefined && posting.links.length > 0) {
          throw new BadUserInputError(
            `postings[${postingIndex}].links refused; beancount postings have no link slot, put links on the transaction instead`,
          );
        }
      });
      return {
        type: "transaction",
        date: entry.date,
        flag: entry.flag,
        // Absent (not empty-string) mirrors the wire shape `directiveToText`
        // consumes: `EntryPrinter.Transaction` only appends the payee/narration
        // strings that are truthy.
        ...(entry.payee ? { payee: entry.payee } : {}),
        ...(entry.narration ? { narration: entry.narration } : {}),
        tags: entry.tags ?? [],
        links: entry.links ?? [],
        postings: entry.postings.map((posting) => ({
          account: posting.account,
          // An omitted amount stays omitted: the plaintext printer renders
          // the posting elided, exactly as the user wrote it (w2/m26).
          ...(posting.units
            ? {
                units: {
                  number: toBeancountNumber(posting.units.number),
                  currency: posting.units.currency,
                },
              }
            : {}),
          ...(posting.price
            ? {
                price: {
                  number: toBeancountNumber(posting.price.number),
                  currency: posting.price.currency,
                },
              }
            : {}),
          // A typed cost is always a simple per-unit lot (`{100 USD [,
          // date] [, "label"]}`); total/compound costs stay raw-text-only.
          ...(posting.cost
            ? {
                cost: {
                  number: {
                    kind: "per_unit",
                    value: toBeancountNumber(posting.cost.number),
                  },
                  currency: posting.cost.currency,
                  ...(posting.cost.date ? { date: posting.cost.date } : {}),
                  ...(posting.cost.label ? { label: posting.cost.label } : {}),
                },
              }
            : {}),
          ...(posting.flag ? { flag: posting.flag } : {}),
          ...metaOf(posting),
          // Total price has no engine representation (price is a bare
          // per-unit AmountValue); it rides a render-side extension the
          // sibling renderer reads back (w23-routine/m6/t010).
          ...(posting.totalPrice
            ? {
                totalPrice: {
                  number: toBeancountNumber(posting.totalPrice.number),
                  currency: posting.totalPrice.currency,
                },
              }
            : {}),
        })),
        ...metaOf(entry),
      };
    }
    case "commodity":
      return {
        type: "commodity",
        date: input.entry.date,
        currency: input.entry.currency,
        ...metaOf(input.entry),
      };
    case "price": {
      const { entry } = input;
      return {
        type: "price",
        date: entry.date,
        currency: entry.currency,
        amount: {
          number: toBeancountNumber(entry.amount.number),
          currency: entry.amount.currency,
        },
        ...metaOf(entry),
      };
    }
    case "note":
      return {
        type: "note",
        date: input.entry.date,
        account: input.entry.account,
        comment: input.entry.content,
        ...metaOf(input.entry),
      };
    case "balance":
      return {
        type: "balance",
        date: input.entry.date,
        account: input.entry.account,
        amount: {
          number: toBeancountNumber(input.entry.amount.number),
          currency: input.entry.amount.currency,
        },
        ...(input.entry.tolerance
          ? { tolerance: toBeancountNumber(input.entry.tolerance) }
          : {}),
        ...metaOf(input.entry),
      };
    case "open":
      return {
        type: "open",
        date: input.entry.date,
        account: input.entry.account,
        currencies: input.entry.currencies ?? [],
        ...(input.entry.booking ? { booking: input.entry.booking } : {}),
        ...metaOf(input.entry),
      };
    case "close":
      return {
        type: "close",
        date: input.entry.date,
        account: input.entry.account,
        ...metaOf(input.entry),
      };
    case "pad":
      return {
        type: "pad",
        date: input.entry.date,
        account: input.entry.account,
        source_account: input.entry.sourceAccount,
        ...metaOf(input.entry),
      };
    case "custom": {
      const { entry } = input;
      return {
        type: "custom",
        date: entry.date,
        custom_type: entry.type,
        values: (entry.values ?? []).map(toTypedValue),
      };
    }
    // NOTE: the bulk-entries contract has no `budget` entry type — a budget
    // arrives as `custom` above. This case is reachable only from in-process
    // callers that build the union directly.
    case "budget": {
      const { entry } = input;
      const values: TypedValueJson[] = [
        { type: "account", value: entry.account },
        { type: "string", value: entry.interval },
        {
          type: "amount",
          value: {
            number: toBeancountNumber(entry.amount.number),
            currency: entry.amount.currency,
          },
        },
      ];
      return {
        type: "custom",
        date: entry.date,
        custom_type: "budget",
        values,
      };
    }
    case "document": {
      const { entry } = input;
      return {
        type: "document",
        date: entry.date,
        account: entry.account,
        path: entry.filename,
        ...(entry.tags ? { tags: entry.tags } : {}),
        ...(entry.links ? { links: entry.links } : {}),
        ...metaOf(entry),
      };
    }
    case "event":
      return {
        type: "event",
        date: input.entry.date,
        event_type: input.entry.type,
        value: input.entry.description,
        ...metaOf(input.entry),
      };
  }
}

/**
 * Render one `LedgerEntryInput` to the exact beancount text
 * `fava.file.format_entries([directive])` produces for it: the directive body
 * (alignment, quoting/escaping, sorted `#tag`/`^link`, cost/price, metadata,
 * custom values including the budget case) followed by the trailing blank line
 * that `format_entries` appends after every entry.
 *
 * The bulk-entries handler groups inputs by target file and appends each
 * group's outputs to the file with `appendBlocks`, which keeps one blank line
 * between entries and ends the file with a single newline, as Fava's
 * `insert_entry` does (w5/1260).
 *
 * `currencyColumn` is the ledger's Fava `currency-column`, which Fava's
 * `insert_entry` aligns a new entry to. The Python service always wrote 61;
 * with it decommissioned, a ledger that sets the option gets its own column
 * here as in the dashboard's editor (w3-routine/691). Absent, it is 61.
 *
 * `indent` is the ledger's Fava `indent`, the depth `insert_entry` writes an
 * entry's metadata and postings at; posting metadata stays 4 deep, as stock's
 * printer writes it (w31-routine/424). Absent, it is 2.
 */
export function entryInputToText(
  input: LedgerEntryInput,
  currencyColumn?: number,
  indent?: number,
): string {
  // The caller's meta values are strings by contract: written as given.
  return `${directiveToText(toDirective(input), {
    literalStringMeta: true,
    currencyColumn,
    indent,
  })}\n`;
}
