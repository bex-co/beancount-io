import type {
  AmountValue,
  CostNumberJson,
  DirectiveJson,
  MetaValueJson,
  PostingJson,
  TypedValueJson,
} from "@rustledger/wasm";
import type {
  DirectiveType,
  JournalAmountPublic,
  JournalBalancePublic,
  JournalClosePublic,
  JournalCommodityPublic,
  JournalCostPublic,
  JournalCustomPublic,
  JournalDocumentPublic,
  JournalEventPublic,
  JournalNotePublic,
  JournalOpenPublic,
  JournalPadPublic,
  JournalPostingPublic,
  JournalPricePublic,
  JournalQueryPublic,
  JournalTransactionPublic,
} from "@/foundation/ledger-api-types";
import {
  CustomSubtype,
  DocumentSubtype,
  TransactionSubtype,
} from "@/foundation/ledger-api-types";
import BigNumber from "bignumber.js";
import { subtractDecimal } from "./balance-residual";
import { codePoints, padEnd, padStart } from "./code-point-width";
import { isIsoDate } from "./directive-filter";
import type { EntryDocumentFiles } from "./document-files";
import { documentFilePath } from "./document-validation";
import { hashEntry } from "./entry-hash";
import { isUnbookedDirective } from "./plugins/provenance";
import {
  directiveStringList,
  endsInsideString,
  type SourceSyntax,
} from "./source-slice";
import { withStockLines } from "./stock-lines";
import {
  perUnitFromTotalCost,
  perUnitFromTotalCostString,
  totalOfCutQuotient,
} from "./total-cost";

/**
 * Journal item serialization + subtype filters + per-directive plaintext —
 * parity for the fava-slim `journal.py` endpoints (`getJournal` /
 * `plaintextJournal`).
 *
 * Faithful reimplementation of `app.utils.journal_serializer.serialize_directive`
 * (the JSON shape returned by `getJournal`), the `filter_*_subtypes` helpers, and
 * `fava.beans.str.to_string(entry, _indent=2)` (the plaintext-journal renderer),
 * consuming rustledger `DirectiveJson` instead of live beancount objects.
 *
 * PARITY NOTES (see module doc-comment in the returned notes):
 * - `entry_hash` uses the canonical, golden-validated `hashEntry` implementation
 *   (`exclude_meta=True`). The orchestrator replaces it with the full-stream,
 *   occurrence-disambiguated ID for production journal responses.
 * - Serialized `meta` carries only the user metadata rustledger surfaces; the
 *   Python service additionally includes `filename`/`lineno` (kept by
 *   `sanitize_meta`, which only strips dunder keys). Those source-location keys
 *   are unavailable here.
 * - `Balance.diff_amount` is `null` for a passing assertion, which matches. A
 *   failed one is not on rustledger's `DirectiveJson`; its validator reports it
 *   as an `E2001` error instead, which {@link failedBalanceDiffs} joins back
 *   onto the directive as beancount's `actual − expected` (w21/087).
 * - `Balance` also carries the asserted `amount` and its explicit `tolerance`,
 *   which the Python `serialize_directive` dropped, so a journal row can show
 *   what was asserted (w3-routine/556). The fields are additive.
 * - `directiveToText` renders numbers from rustledger's own source-preserving
 *   strings rather than reproducing beancount's ledger-global `DisplayContext`
 *   (`MOST_COMMON` precision), which can re-pad numbers to a ledger-wide common
 *   scale. Matches when the source scale already is the common scale.
 */

/** Serialized metadata value — matches the `Meta` DTO (`string|number|boolean|null`). */
type MetaOut = Record<string, string | number | boolean | null>;

/** The serialized-directive union returned by `getJournal`. */
export type JournalItem =
  | JournalTransactionPublic
  | JournalBalancePublic
  | JournalCommodityPublic
  | JournalClosePublic
  | JournalCustomPublic
  | JournalDocumentPublic
  | JournalEventPublic
  | JournalNotePublic
  | JournalOpenPublic
  | JournalPadPublic
  | JournalPricePublic
  | JournalQueryPublic;

const DIRECTIVE_TYPE_BY_TAG: Record<DirectiveJson["type"], DirectiveType> = {
  transaction: "Transaction" as DirectiveType,
  balance: "Balance" as DirectiveType,
  commodity: "Commodity" as DirectiveType,
  close: "Close" as DirectiveType,
  custom: "Custom" as DirectiveType,
  document: "Document" as DirectiveType,
  event: "Event" as DirectiveType,
  note: "Note" as DirectiveType,
  open: "Open" as DirectiveType,
  pad: "Pad" as DirectiveType,
  price: "Price" as DirectiveType,
  query: "Query" as DirectiveType,
};

// --- meta / value serialization ------------------------------------------

/**
 * Serialize a rustledger `MetaValueJson` into the DTO's `Meta` value space.
 * Amount-shaped meta (`{number,currency}`, which the DTO can't represent) is
 * stringified as `"<number> <currency>"` (matches beancount's `str(Amount)`).
 */
function serializeMetaValue(
  value: MetaValueJson,
): string | number | boolean | null {
  if (value === null) return null;
  if (typeof value === "string" || typeof value === "boolean") return value;
  return `${value.number} ${value.currency}`;
}

/**
 * Serialize a rustledger meta map. Mirrors `sanitize_meta`: dunder keys
 * (`__x__`) are dropped. Returns `null` when there is no user metadata (Fava's
 * `sanitize_meta` returns `None` for an empty/absent map).
 */
function serializeMeta(
  meta: Record<string, MetaValueJson> | undefined,
): MetaOut | null {
  if (!meta) return null;
  const out: MetaOut = {};
  let hasKey = false;
  Object.keys(meta).forEach((key) => {
    if (key.startsWith("__") && key.endsWith("__")) return;
    out[key] = serializeMetaValue(meta[key]);
    hasKey = true;
  });
  return hasKey ? out : null;
}

function serializeAmount(amount: AmountValue): JournalAmountPublic {
  return { number: amount.number, currency: amount.currency };
}

/**
 * Extract the per-unit cost number from a rustledger `CostNumberJson`. Fava's
 * `JournalCost.number` is the per-unit `Cost.number` (a booked lot), so we take
 * the per-unit component for each cost-number kind.
 *
 * A total the engine booked keeps the engine's per-unit figure here, which
 * the lots in the stream match on: `directiveToText` writes the stream back
 * for the engine to read. The journal shapes show stock's figure through
 * {@link shownPerUnitCost} instead (w31-routine/265).
 */
function costNumberToPerUnit(
  number: CostNumberJson,
  unitsNumber: string | undefined,
): string {
  switch (number.kind) {
    case "per_unit":
      return number.value;
    case "total": {
      return (
        perUnitFromTotalCostString(number.value, unitsNumber) ?? number.value
      );
    }
    case "compound":
    case "per_unit_from_total":
      return number.per_unit;
    default:
      return "0";
  }
}

/**
 * A posting's per-unit cost as the journal shows it: stock's figure where
 * the parse marked one for a lot bought with a total (w31-routine/265), else the
 * engine's.
 */
export function shownPerUnitCost(
  posting: PostingJson,
  number: CostNumberJson,
): string {
  return costNumberToPerUnit(number, posting.units?.number);
}

/**
 * A posting's per-unit price as the journal shows it: a `@@` total divided
 * as stock divides it, where the parse marked one (w31-routine/265).
 */
export function shownPrice(posting: PostingJson): AmountValue | undefined {
  return posting.price;
}

/**
 * A posting's cost as the journal shows it, per unit (w31-routine/265). The
 * payee and narration lookups template a posting with it (w31-routine/630).
 */
export function serializeCost(posting: PostingJson): JournalCostPublic | null {
  const cost = posting.cost;
  if (!cost) return null;
  return {
    number: cost.number ? shownPerUnitCost(posting, cost.number) : "0",
    currency: cost.currency ?? "",
    date: cost.date ?? "",
    label: cost.label ?? null,
  };
}

function serializePosting(posting: PostingJson): JournalPostingPublic {
  const price = shownPrice(posting);
  return {
    account: posting.account,
    units: posting.units
      ? serializeAmount(posting.units)
      : { number: "", currency: "" },
    cost: serializeCost(posting),
    price: price ? serializeAmount(price) : null,
    meta: serializeMeta(posting.meta),
    flag: posting.flag ?? null,
  };
}

/**
 * Flatten a rustledger `TypedValueJson` into the DTO's `CustomValue` space —
 * matches `serialize_custom_value`: an `Amount` becomes `{number,currency}`,
 * everything else (string/account/currency/tag/link/date/number/bool/null) is
 * its raw scalar. `date`/`number` stay as their stringified form (matching
 * `str(date)`/`str(Decimal)`).
 */
function serializeCustomValue(
  value: TypedValueJson,
): string | number | boolean | null | JournalAmountPublic {
  if (value.type === "amount") {
    return serializeAmount(value.value);
  }
  return value.value;
}

// --- failed balance assertions --------------------------------------------

/** `Balance failed for Assets:Cash: expected 50.00 USD, got 49.75 USD` (E2001). */
const BALANCE_FAILED =
  /^Balance failed for (\S+): expected (-?[\d.]+) (\S+), got (-?[\d.]+) (\S+)$/;

/**
 * `Balance exceeds explicit tolerance for Assets:Cash: expected 99.995 USD ~
 * 0.001, got 100.00 USD (difference: 0.005)` (E2002): an assertion that wrote
 * its own `~ tolerance` fails with this, not with E2001 (w21/533).
 */
const TOLERANCE_FAILED = withStockLines(
  /^Balance exceeds explicit tolerance for (\S+): expected (-?[\d.]+) (\S+) ~ ([\d.]+), got (-?[\d.]+) (\S+)(?: \(difference: .*\))?$/,
);

/** The same quantity however it was written: `50`, `50.0` and `50.00`. */
function decimalKey(number: string): string {
  return new BigNumber(number).toFixed();
}

/** What an assertion and its error share: the explicit tolerance is part of it. */
function assertionKey(
  account: string,
  amount: string,
  currency: string,
  tolerance: string,
): string {
  return `${account}\u0000${decimalKey(amount)}\u0000${currency}\u0000${tolerance === "" ? "" : decimalKey(tolerance)}`;
}

/**
 * Each failing Balance directive's `diff_amount` (actual − expected), joined
 * from the validator's `E2001` and `E2002` errors, which name the account and both
 * amounts but carry no date. A key (account, asserted amount) shared by more
 * assertions than errors cannot say which of them failed, so those stay null
 * rather than mark a passing assertion failed; otherwise errors pair with
 * their assertions in date order. The validator checks assertions in date
 * order, so that is the order its errors come in whatever line each sits on: a
 * file that is not in date order (a backdated assertion appended last) put the
 * errors by line against the assertions by date and swapped their differences
 * (w21/532).
 */
export function failedBalanceDiffs(
  directives: readonly DirectiveJson[],
  errors: readonly {
    message: string;
    code?: string | null;
    file?: string | null;
    line?: number | null;
    date?: string;
  }[],
): Map<DirectiveJson, JournalAmountPublic> {
  const failures = new Map<
    string,
    { diff: JournalAmountPublic; date?: string }[]
  >();
  for (const error of errors) {
    const message = error.message.trim();
    let account: string;
    let expected: string;
    let currency: string;
    let got: string;
    let gotCurrency: string;
    let tolerance = "";
    if (error.code === "E2001") {
      const match = BALANCE_FAILED.exec(message);
      if (!match) continue;
      [, account, expected, currency, got, gotCurrency] = match;
    } else if (error.code === "E2002") {
      const match = TOLERANCE_FAILED.exec(message);
      if (!match) continue;
      [, account, expected, currency, tolerance, got, gotCurrency] = match;
    } else {
      continue;
    }
    if (gotCurrency !== currency) continue;
    const key = assertionKey(account, expected, currency, tolerance);
    const list = failures.get(key) ?? [];
    list.push({
      diff: { number: subtractDecimal(got, expected), currency },
      date: error.date,
    });
    failures.set(key, list);
  }
  const diffs = new Map<DirectiveJson, JournalAmountPublic>();
  if (failures.size === 0) return diffs;

  const assertions = new Map<string, DirectiveJson[]>();
  for (const directive of directives) {
    if (directive.type !== "balance") continue;
    const key = assertionKey(
      directive.account,
      directive.amount.number,
      directive.amount.currency,
      directive.tolerance ?? "",
    );
    if (!failures.has(key)) continue;
    const list = assertions.get(key) ?? [];
    list.push(directive);
    assertions.set(key, list);
  }
  for (const [key, list] of failures) {
    const candidates = assertions.get(key) ?? [];
    // Failures that name their assertion's date pair with it, however many
    // other assertions share the amount (w21/677).
    if (list.every((failure) => failure.date !== undefined)) {
      for (const failure of list) {
        const match = candidates.filter(
          (directive) => directive.date === failure.date,
        );
        if (match.length === 1) diffs.set(match[0], failure.diff);
      }
      continue;
    }
    if (candidates.length !== list.length) continue;
    const dated = [...candidates].sort((a, b) =>
      a.date < b.date ? -1 : a.date > b.date ? 1 : 0,
    );
    dated.forEach((directive, i) => diffs.set(directive, list[i].diff));
  }
  return diffs;
}

// --- serializeDirective ---------------------------------------------------

/**
 * Serialize a rustledger `DirectiveJson` into a journal item — parity for
 * `serialize_directive`. A `query` directive is a `Query` item carrying its
 * `name` and `query_string`, as Fava's journal lists it (w31-routine/145): fava-slim
 * had no schema for one, and labeling it `Custom` made the journal disagree
 * with the entries count and refuse `directiveTypes: ["Query"]`.
 *
 * An entry whose `document*` metadata names a `document` entry carries the
 * file it names as `document_files`, `{key: filename}`, on the entry and on
 * each posting the key is on ({@link entryDocumentFiles}, w31-routine/389). Only
 * then, so every other row is byte for byte as before.
 */
export function serializeDirective(
  directive: DirectiveJson,
  balanceDiffs?: ReadonlyMap<DirectiveJson, JournalAmountPublic>,
  documentFiles?: ReadonlyMap<DirectiveJson, EntryDocumentFiles>,
): JournalItem {
  const item = serializeItem(directive, balanceDiffs);
  const files = documentFiles?.get(directive);
  if (files === undefined) return item;
  const withFiles: JournalItem = files.entry
    ? { ...item, document_files: files.entry }
    : { ...item };
  const { postings } = files;
  if (postings !== undefined && "postings" in withFiles) {
    withFiles.postings = withFiles.postings.map((posting, position) => {
      const keys = postings.get(position);
      return keys === undefined
        ? posting
        : { ...posting, document_files: keys };
    });
  }
  return withFiles;
}

function serializeItem(
  directive: DirectiveJson,
  balanceDiffs?: ReadonlyMap<DirectiveJson, JournalAmountPublic>,
): JournalItem {
  const date = directive.date;
  const directive_type = DIRECTIVE_TYPE_BY_TAG[directive.type];
  const entry_hash = hashEntry(directive);
  const meta = serializeMeta(directive.meta);

  switch (directive.type) {
    case "transaction":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        flag: directive.flag,
        payee: directive.payee ?? null,
        // beancount narration is always a string — fava emits '' (never null);
        // live-verified on bean-example (big-ledger bake-off caught this)
        narration: directive.narration ?? "",
        postings: directive.postings.map(serializePosting),
        tags: [...directive.tags],
        links: [...directive.links],
        // Only when true, so every other response is byte-for-byte as before
        // (w21/678).
        ...(isUnbookedDirective(directive) ? { not_booked: true } : {}),
      };
    case "balance":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        account: directive.account,
        amount: serializeAmount(directive.amount),
        tolerance: directive.tolerance ?? null,
        diff_amount: balanceDiffs?.get(directive) ?? null,
      };
    case "commodity":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        currency: directive.currency,
      };
    case "close":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        account: directive.account,
      };
    case "custom":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        type: directive.custom_type,
        values: (directive.values ?? []).map(
          serializeCustomValue,
        ) as JournalCustomPublic["values"],
      };
    case "document":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        filename: documentFilePath(directive),
        account: directive.account,
        tags: directive.tags ? [...directive.tags] : [],
        links: directive.links ? [...directive.links] : [],
      };
    case "event":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        type: directive.event_type,
        description: directive.value,
      };
    case "note":
      // The engine's note has no tags or links; the parse restores them from
      // source and `link_documents` adds its `dok-` link. Fava 1.31
      // serialises both, as on a document (w31-routine/341).
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        account: directive.account,
        comment: directive.comment,
        tags: [...directiveStringList(directive, "tags")],
        links: [...directiveStringList(directive, "links")],
      };
    case "open":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        account: directive.account,
        currencies:
          directive.currencies.length > 0 ? [...directive.currencies] : null,
        booking: directive.booking ?? null,
      };
    case "pad":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        account: directive.account,
        source_account: directive.source_account,
      };
    case "price":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        currency: directive.currency,
        amount: serializeAmount(directive.amount),
      };
    case "query":
      return {
        entry_hash,
        directive_type,
        date,
        meta,
        name: directive.name,
        query_string: directive.query_string,
      };
    default:
      throw new Error(
        `Unknown directive type: ${(directive as { type: string }).type}`,
      );
  }
}

// --- filters --------------------------------------------------------------

/** Filter by `directive_type` — parity for `getJournal`'s `directive_types` filter. */
export function filterDirectiveTypes(
  item: JournalItem,
  types: DirectiveType[],
): boolean {
  if (types.length === 0) return true;
  return types.includes(item.directive_type);
}

/** Parity for `filter_transaction_subtypes`. Non-transactions pass through. */
export function filterTransactionSubtypes(
  item: JournalItem,
  subtypes: TransactionSubtype[],
): boolean {
  if (subtypes.length === 0) return true;
  if (item.directive_type !== ("Transaction" as DirectiveType)) return true;
  const flag = (item as JournalTransactionPublic).flag;
  if (subtypes.includes(TransactionSubtype.Cleared) && flag === "*")
    return true;
  if (subtypes.includes(TransactionSubtype.Pending) && flag === "!")
    return true;
  return (
    subtypes.includes(TransactionSubtype.Other) && flag !== "*" && flag !== "!"
  );
}

/** Parity for `filter_document_subtypes`. Non-documents pass through. */
export function filterDocumentSubtypes(
  item: JournalItem,
  subtypes: DocumentSubtype[],
): boolean {
  if (subtypes.length === 0) return true;
  if (item.directive_type !== ("Document" as DirectiveType)) return true;
  const tags = (item as JournalDocumentPublic).tags ?? [];
  if (
    subtypes.includes(DocumentSubtype.Discovered) &&
    tags.includes("discovered")
  ) {
    return true;
  }
  return subtypes.includes(DocumentSubtype.Linked) && tags.includes("linked");
}

/** Parity for `filter_custom_subtypes`. Non-customs pass through. */
export function filterCustomSubtypes(
  item: JournalItem,
  subtypes: CustomSubtype[],
): boolean {
  if (subtypes.length === 0) return true;
  if (item.directive_type !== ("Custom" as DirectiveType)) return true;
  return (
    subtypes.includes(CustomSubtype.Budget) &&
    (item as JournalCustomPublic).type === "budget"
  );
}

/** Optional display selectors shared by journal and account-journal reads. */
export type JournalDisplayFilters = {
  directiveTypes?: DirectiveType[];
  transactionSubtypes?: TransactionSubtype[];
  documentSubtypes?: DocumentSubtype[];
  customSubtypes?: CustomSubtype[];
};

/**
 * Apply the main journal's omitted/empty-list semantics: absent or empty
 * selector lists do not restrict; non-empty lists keep matching rows only.
 */
export function matchesJournalDisplayFilters(
  item: JournalItem,
  filters: JournalDisplayFilters,
): boolean {
  if (
    filters.directiveTypes?.length &&
    !filterDirectiveTypes(item, filters.directiveTypes)
  ) {
    return false;
  }
  if (
    filters.transactionSubtypes?.length &&
    !filterTransactionSubtypes(item, filters.transactionSubtypes)
  ) {
    return false;
  }
  if (
    filters.documentSubtypes?.length &&
    !filterDocumentSubtypes(item, filters.documentSubtypes)
  ) {
    return false;
  }
  if (
    filters.customSubtypes?.length &&
    !filterCustomSubtypes(item, filters.customSubtypes)
  ) {
    return false;
  }
  return true;
}

// --- directiveToText (plaintext journal) ----------------------------------

/** Fava's default `currency-column`, for a ledger that sets none. */
const DEFAULT_CURRENCY_COLUMN = 61;
/**
 * The widest `currency-column` honored, as `bea format -c` allows: a ledger
 * can set any number, and padding to it would build one string that long
 * per posting in the shared service.
 */
const MAX_CURRENCY_COLUMN = 200;
/** Fava's default `indent`, for a ledger that sets none. */
const DEFAULT_INDENT = 2;
/** The deepest `indent` honored, for the reason the column is capped. */
const MAX_INDENT = 200;
/** Stock's printer writes posting metadata 4 deep, whatever the indent. */
const POSTING_META_INDENT = "    ";
const META_IGNORE = new Set(["filename", "lineno"]);
// `fava.core.misc.ALIGN_RE`, splitting on the blanks the printer writes. `\s`
// is every Unicode space too, and Beancount reads one after an account
// (`Assets:Cash<U+00A0>`) as part of its name: dropped, the text named another
// account (w31-routine/667).
const ALIGN_RE = withStockLines(
  /^([^";]*?)[ \t]+([-+]?[ \t]*[\d,]+(?:\.\d*)?)[ \t]+([A-Z][A-Z0-9'._-]{0,22}[A-Z0-9]\b.*)$/,
);
/** The blanks that end a line, and no other space, as in {@link ALIGN_RE}. */
const TRAILING_BLANKS_RE = /[ \t]+$/;
// Matches beancount `align_position_strings`' currency-search (first uppercase).
const FIRST_UPPER_RE = /[A-Z]/;

function escapeString(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

/**
 * beancount renders non-string meta literals UNQUOTED (`amortize_months: 3`,
 * `effective: 2024-01-01`), but rustledger's wire stringifies them
 * (`MetaValueJson` has no number/date variant), so a `3` arrives
 * indistinguishable from `"3"`. Render number/date-shaped strings unquoted —
 * matching the Python printer for the overwhelmingly-common case (numeric
 * plugin meta like `amortize_months`). A caller that has the source says
 * which of them it quoted (`quotedInSource`); without it, a QUOTED numeric
 * string round-trips to the unquoted literal.
 */
const NUMBER_LITERAL_RE = /^-?\d+(\.\d+)?$/;

/**
 * Whether `directiveToText` guesses a string meta value is a number or date.
 * A date-shaped value that is no calendar day (`0000-00-00`, `2026-02-30`)
 * is not: stock refuses it written bare, so it can only have been a string,
 * and written bare it failed the export's bean-check (w31-routine/257).
 */
export function looksLikeMetaLiteral(value: string): boolean {
  return NUMBER_LITERAL_RE.test(value) || isIsoDate(value);
}

/**
 * How `directiveToText` treats string metadata. Re-serializing a parsed entry
 * must guess (see above); a caller's own entry states its values as strings,
 * and guessing turned `"00123"` into the number `123` (w23-routine/053).
 */
export interface DirectiveTextOptions {
  /** Quote every string meta value, never reading it as a number or date. */
  readonly literalStringMeta?: boolean;
  /**
   * Whether the source wrote a number- or date-shaped value in quotes, for a
   * stream the engine reads back (w31-routine/179) and the plaintext export
   * (w31-routine/257). `undefined` leaves it to the guess.
   */
  readonly quotedInSource?: (key: string, value: string) => boolean | undefined;
  /**
   * Write an empty payee as `""`. Stock's printer leaves it out, and the
   * engine then reads the payee as NULL instead of `""` (w31-routine/179).
   */
  readonly keepEmptyPayee?: boolean;
  /**
   * Write the per-unit cost and price stock holds for a posting written with
   * a total, as the journal shows them (w31-routine/265), for text no engine reads
   * back: BQL `PRINT` (w31-routine/322). The stream the engine reads keeps its own.
   */
  readonly stockFigures?: boolean;
  /**
   * Write what the engine divided from a total as that total, so that it weighs
   * the same when the engine reads it back. The engine cuts the quotient to 28
   * digits: units times it can miss the total, and whole amounts allow no
   * residue (w23-routine/544).
   */
  readonly totals?: boolean;
  /**
   * The 1-based column currencies line up at: the ledger's Fava
   * `currency-column` for a written entry, as Fava's `insert_entry` aligns
   * one (w3-routine/691). 61, Fava's default, when absent; at most 200.
   */
  readonly currencyColumn?: number;
  /**
   * How many spaces deep an entry's metadata and postings go: the ledger's
   * Fava `indent` for a written entry, as Fava's `insert_entry` indents one
   * (w31-routine/424). 2, Fava's default, when absent; at most 200.
   */
  readonly indent?: number;
}

/**
 * The prefix of an entry's metadata and posting lines: Fava's
 * `prefix=" " * indent`, which stock's `EntryPrinter` replaces with two spaces
 * when it is empty (`prefix or "  "`), so an `indent` below 1 writes 2.
 */
function indentPrefix(indent: number | undefined): string {
  const depth =
    indent === undefined || indent < 1
      ? DEFAULT_INDENT
      : Math.min(indent, MAX_INDENT);
  return " ".repeat(depth);
}

/** Port of beancount `EntryPrinter.write_metadata` (excluding filename/lineno/dunder). */
function renderMetadata(
  meta: Record<string, MetaValueJson> | undefined,
  prefix: string,
  options: DirectiveTextOptions = {},
): string {
  if (!meta) return "";
  let out = "";
  Object.keys(meta).forEach((key) => {
    if (META_IGNORE.has(key) || key.startsWith("__")) return;
    const value = meta[key];
    let valueStr: string;
    if (typeof value === "string") {
      valueStr =
        !options.literalStringMeta &&
        looksLikeMetaLiteral(value) &&
        options.quotedInSource?.(key, value) !== true
          ? value
          : `"${escapeString(value)}"`;
    } else if (typeof value === "boolean") {
      valueStr = value ? "TRUE" : "FALSE";
    } else if (value === null) {
      valueStr = "";
    } else {
      // amount-shaped meta → `str(Amount)`
      valueStr = `${value.number} ${value.currency}`;
    }
    out += `${prefix}${key}: ${valueStr}\n`;
  });
  return out;
}

/**
 * `currency` before a `,` or a `}`: stock's lexer, and the engine's since
 * 0.25, reads a one-letter currency only before a blank (`{100 X , …}`), and
 * refuses the line otherwise (w6/m14).
 */
const beforePunctuation = (currency: string) =>
  currency.length === 1 ? `${currency} ` : currency;

/**
 * The total a posting's cost was divided from. A part that a plugin made of a
 * purchase still names the total of the whole: it is read as a price is.
 */
function totalCostOf({ units, cost }: PostingJson): string | undefined {
  if (!units || cost?.number?.kind !== "per_unit_from_total") return undefined;
  const { total, per_unit: booked } = cost.number;
  const off = perUnitFromTotalCost(total, units.number)?.minus(booked).abs();
  return off?.lte(new BigNumber(booked).abs().shiftedBy(-10))
    ? total
    : totalOfCutQuotient(booked, units.number);
}

/**
 * Render a posting's position string (`units [{cost}] [@ price]`), at the
 * engine's figures unless `stockFigures` says otherwise: the parse reads this
 * text back, and a lot it writes at stock's per-unit cost would not match the
 * sales booked from it at the engine's (w31-routine/265).
 */
function renderPositionString(
  posting: PostingJson,
  { stockFigures = false, totals = false }: DirectiveTextOptions,
): string {
  if (!posting.units) return "";
  let str = `${posting.units.number} ${posting.units.currency}`;
  if (posting.cost) {
    const parts: string[] = [];
    const total = totals ? totalCostOf(posting) : undefined;
    if (posting.cost.number) {
      const number =
        total ??
        (stockFigures
          ? shownPerUnitCost(posting, posting.cost.number)
          : costNumberToPerUnit(posting.cost.number, posting.units.number));
      const { currency } = posting.cost;
      parts.push(
        currency ? `${number} ${beforePunctuation(currency)}` : number,
      );
    }
    if (posting.cost.date) parts.push(posting.cost.date);
    if (posting.cost.label) parts.push(`"${escapeString(posting.cost.label)}"`);
    const cost = `{${parts.join(", ")}}`;
    str = `${str} ${total === undefined ? cost : `{${cost}}`}`;
  }
  const price = stockFigures ? shownPrice(posting) : posting.price;
  if (price) {
    // A posting with a cost weighs its cost.
    const total =
      totals && !posting.cost
        ? totalOfCutQuotient(price.number, posting.units.number)
        : undefined;
    str += ` ${total === undefined ? `@ ${price.number}` : `@@ ${total}`} ${price.currency}`;
  }
  // Total price rides a render-side extension like posting tags (w23-routine/m6/t010).
  // Both set renders both, which the engine bean-check refuses — the typed
  // API refuses the combination before it ever gets here.
  const totalPrice = (posting as PostingJson & { totalPrice?: AmountValue })
    .totalPrice;
  if (totalPrice) {
    str += ` @@ ${totalPrice.number} ${totalPrice.currency}`;
  }
  return str;
}

/** Port of beancount `align_position_strings`: align on the first currency char. */
function alignPositionStrings(strings: string[]): {
  aligned: string[];
  width: number;
} {
  let maxBefore = 0;
  let maxAfter = 0;
  let maxUnknown = 0;
  const items: Array<[string, string] | string> = [];
  strings.forEach((str) => {
    const match = FIRST_UPPER_RE.exec(str);
    if (match && match.index !== 0) {
      const before = str.slice(0, match.index);
      const after = str.slice(match.index);
      maxBefore = Math.max(codePoints(before), maxBefore);
      maxAfter = Math.max(codePoints(after), maxAfter);
      items.push([before, after]);
    } else {
      maxUnknown = Math.max(codePoints(str), maxUnknown);
      items.push(str);
    }
  });
  const maxTotal = Math.max(maxBefore + maxAfter, maxUnknown);
  const maxAfterPrime = maxTotal - maxBefore;
  const aligned = items.map((item) =>
    typeof item === "string"
      ? padEnd(item, maxTotal)
      : `${padStart(item[0], maxBefore)}${padEnd(item[1], maxAfterPrime)}`,
  );
  return { aligned, width: maxTotal };
}

/** Each of `values` once, sorted: a frozenset as `sorted()` lists it (w31-routine/417). */
const sortedOnce = (values: readonly string[]) => [...new Set(values)].sort();

/**
 * Sorted `#tag`/`^link` suffix, matching `sorted(tags)` then `sorted(links)`,
 * space-separated as `printer.format_entry` writes them (`#t1 #t2 ^l1 ^l2`; an
 * unspaced `#t1#t2^l1^l2` reads back the same but is not the module's
 * byte-identical contract, w23-routine/238). Beancount's tags and links are sets, so
 * one written twice (`tags: ["a", "a"]`) is written once, as Fava 1.31 writes
 * it (w31-routine/417).
 */
function tagsLinksSuffix(tags: string[], links: string[]): string {
  const parts = [
    ...sortedOnce(tags).map((tag) => `#${tag}`),
    ...sortedOnce(links).map((link) => `^${link}`),
  ];
  return parts.join(" ");
}

function renderTransaction(
  directive: Extract<DirectiveJson, { type: "transaction" }>,
  options: DirectiveTextOptions,
  prefix: string,
): string {
  const header: string[] = [];
  const payee =
    directive.payee || (options.keepEmptyPayee && directive.payee === "")
      ? directive.payee
      : undefined;
  if (payee !== undefined) header.push(`"${escapeString(payee)}"`);
  if (directive.narration) {
    header.push(`"${escapeString(directive.narration)}"`);
  } else if (payee !== undefined) {
    header.push('""');
  }
  const suffix = tagsLinksSuffix(directive.tags, directive.links);
  if (suffix) header.push(suffix);

  let out = `${directive.date} ${directive.flag} ${header.join(" ")}\n`;
  out += renderMetadata(directive.meta, prefix, options);

  const accounts = directive.postings.map((posting) => {
    const flag = posting.flag ? `${posting.flag} ` : "";
    return `${flag}${posting.account}`;
  });
  const widthAccount =
    accounts.length > 0 ? Math.max(...accounts.map(codePoints)) : 1;
  const positions = directive.postings.map((posting) =>
    renderPositionString(posting, options),
  );
  const { aligned, width } = alignPositionStrings(positions);
  const widthPosition = Math.max(1, width);

  directive.postings.forEach((posting, index) => {
    // No tags/links suffix: beancount postings have no tag slot, and the
    // render-side extension that faked one committed stock-invalid bytes
    // (w23-routine/171) — typed inputs refuse them in toDirective instead.
    const line = `${prefix}${padEnd(accounts[index], widthAccount)}  ${padEnd(
      aligned[index],
      widthPosition,
    )}`;
    out += `${line.replace(TRAILING_BLANKS_RE, "")}\n`;
    out += renderMetadata(posting.meta, POSTING_META_INDENT, options);
  });
  return out;
}

/**
 * Per-directive plaintext — parity for
 * `fava.beans.str.to_string(entry, currency_column, indent)` (a beancount
 * `EntryPrinter` render indented `options.indent` deep, 2 by default, +
 * `fava.core.misc.align` to `options.currencyColumn`, 61 by default, with
 * trailing whitespace stripped per line). See PARITY NOTES on number
 * formatting.
 */
export function directiveToText(
  directive: DirectiveJson,
  options: DirectiveTextOptions = {},
): string {
  const prefix = indentPrefix(options.indent);
  let raw: string;
  switch (directive.type) {
    case "transaction":
      raw = renderTransaction(directive, options, prefix);
      break;
    case "balance": {
      const account = padEnd(directive.account, 47);
      const tolerance = directive.tolerance ? `~ ${directive.tolerance} ` : "";
      raw =
        `${directive.date} balance ${account} ${directive.amount.number} ${tolerance}${directive.amount.currency}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    }
    case "open": {
      const account = padEnd(directive.account, 47);
      const currencies = directive.currencies
        .map((currency, index, { length }) =>
          index === length - 1 ? currency : beforePunctuation(currency),
        )
        .join(",");
      const booking = directive.booking ? `"${directive.booking}"` : "";
      raw =
        `${directive.date} open ${account} ${currencies} ${booking}`.replace(
          TRAILING_BLANKS_RE,
          "",
        ) +
        "\n" +
        renderMetadata(directive.meta, prefix, options);
      break;
    }
    case "close":
      raw =
        `${directive.date} close ${directive.account}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    case "commodity":
      raw =
        `${directive.date} commodity ${directive.currency}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    case "pad":
      raw =
        `${directive.date} pad ${directive.account} ${directive.source_account}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    case "note": {
      const { tags = [], links = [] } = directive as SourceSyntax;
      const suffix = tagsLinksSuffix(tags, links);
      raw =
        `${directive.date} note ${directive.account} "${escapeString(
          directive.comment,
        )}"${suffix ? ` ${suffix}` : ""}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    }
    case "document": {
      const tags = directive.tags ?? [];
      const links = directive.links ?? [];
      const suffix = tagsLinksSuffix(tags, links);
      raw =
        `${directive.date} document ${directive.account} "${escapeString(
          directive.path,
        )}"${suffix ? ` ${suffix}` : ""}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    }
    case "price": {
      const currency = padEnd(directive.currency, 22);
      const amount = `${directive.amount.number} ${directive.amount.currency}`;
      raw =
        `${directive.date} price ${currency} ${padStart(amount, 22)}\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    }
    case "event":
      raw =
        `${directive.date} event "${escapeString(
          directive.event_type,
        )}" "${escapeString(directive.value)}"\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    case "query":
      raw =
        `${directive.date} query "${escapeString(
          directive.name,
        )}" "${escapeString(directive.query_string)}"\n` +
        renderMetadata(directive.meta, prefix, options);
      break;
    case "custom": {
      const values = (directive.values ?? []).map(renderCustomValueText);
      raw =
        `${directive.date} custom "${escapeString(directive.custom_type)}" ${values.join(" ")}\n`.replace(
          / \n$/,
          "\n",
        ) + renderMetadata(directive.meta, prefix, options);
      break;
    }
    default:
      throw new Error(
        `Unknown directive type: ${(directive as { type: string }).type}`,
      );
  }
  return stripAndAlign(
    raw,
    Math.min(
      options.currencyColumn ?? DEFAULT_CURRENCY_COLUMN,
      MAX_CURRENCY_COLUMN,
    ),
  );
}

/**
 * Render one custom value for plaintext — parity for `EntryPrinter.Custom`.
 * The engine types a whole number `int`, which its typings leave out: it was
 * written as nothing, and `custom "c" 12` lost its value (w31-routine/322).
 */
function renderCustomValueText(value: TypedValueJson): string {
  if ((value.type as string) === "int") return String(value.value);
  switch (value.type) {
    case "account":
    case "currency":
      return value.value;
    case "string":
    case "tag":
    case "link":
      return `"${escapeString(value.value)}"`;
    case "number":
      return value.value;
    case "date":
      return value.value;
    case "bool":
      return value.value ? "TRUE" : "FALSE";
    case "amount":
      return `${value.value.number} ${value.value.currency}`;
    case "null":
      return "";
    default:
      return "";
  }
}

/** Port of `fava.core.misc.align` + the per-line rstrip in `to_string`. */
function stripAndAlign(raw: string, currencyColumn: number): string {
  const lines = raw.split("\n");
  // `splitlines()` drops the trailing empty produced by a final "\n"; but the
  // printer always ends with "\n" and `align` re-appends one per input line and
  // `to_string` finally rstrips per line and joins with "\n". Reproduce the net
  // effect: align content lines, keep the trailing newline.
  const hadTrailingNewline = raw.endsWith("\n");
  const content = hadTrailingNewline ? lines.slice(0, -1) : lines;
  // Text inside a quoted string is the user's, not layout: a narration line
  // ending in "2 x Milk 3.50 EUR" was padded to the currency column, and
  // trailing spaces and \r dropped, silently changing what was typed
  // (w21/191). A line that starts inside a string is not aligned, and one that
  // ends inside it is not stripped.
  let inside = false;
  const alignedLines = content.map((line) => {
    const startsInside = inside;
    inside = endsInsideString(line, startsInside);
    if (startsInside) return line;
    const match = ALIGN_RE.exec(line);
    if (match) {
      const [, prefix, number, rest] = match;
      const numSpaces =
        currencyColumn - codePoints(prefix) - codePoints(number) - 4;
      const spaces = numSpaces > 0 ? " ".repeat(numSpaces) : "";
      return `${prefix}${spaces}  ${number} ${rest}`;
    }
    return line;
  });
  inside = false;
  const rstripped = alignedLines.map((line) => {
    const startsInside = inside;
    inside = endsInsideString(line, startsInside);
    return inside ? line : line.replace(TRAILING_BLANKS_RE, "");
  });
  return rstripped.join("\n") + (hadTrailingNewline ? "\n" : "");
}
