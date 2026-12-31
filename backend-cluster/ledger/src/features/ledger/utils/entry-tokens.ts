import { isSkippedLine } from "@/foundation/rustledger/tag-lines";
import {
  DATED_HEADER_TOKEN,
  SOURCE_DATE,
  sourceDateOf,
} from "@/foundation/rustledger/source-date";
import { endsInsideString } from "@/foundation/rustledger/source-slice";
import { stockAccountProblem } from "@/foundation/rustledger/stock-account-names";
import { withStrayQuotesMasked } from "@/foundation/rustledger/stray-quotes";
import {
  datedLineStop,
  indentedLineRecovery,
  opensTransaction,
  type DeclarationStop,
} from "@/foundation/rustledger/tag-lines";
import { BadUserInputError } from "@/shared/errors";

/**
 * The tokens a structured entry writes unquoted, checked against Beancount's
 * lexer rules before anything is rendered (w23-routine/033). Written raw, a newline in
 * a tag ended the entry and started directives the caller never sent, and the
 * projected bean-check passed because the smuggled text was valid Beancount.
 *
 * An account takes any non-ASCII character past the start of a part, other
 * than whitespace and controls (w31-routine/082), and its root must be one
 * `is_valid_root` takes, as no option can name another. How a part starts
 * depends on the field:
 *
 * - An `open` names a new account, so it takes only a name stock Beancount
 *   loads too (w31-routine/252): the first part after the root starts with an
 *   uppercase letter or a digit, so `Expenses:食物` is refused and
 *   `Expenses:Food:食物` taken. A later part starts with an uppercase,
 *   titlecase or caseless letter (`Lu`, `Lt`, `Lo`) or `0-9`.
 * - Every other field names an account the ledger should have already, so it
 *   takes what the engine reads: `Expenses:食物` and `Assets:Bank:۱۲۳۴`
 *   (w23-routine/581), and a later part that starts with any non-ASCII
 *   character, such as `Assets:Bank:épargne` or `Assets:Cash:🍕`
 *   (w23-routine/583). One that is not open is refused as an unopened
 *   `Expenses:Food` is, by the projected check.
 *
 * Tags and links are ASCII in both engines' lexers (`#café` read as `#caf`,
 * `#旅行` not at all), and a quoted flag (`'X`) is not Beancount syntax, so
 * neither is accepted (w21/653).
 */
const NON_ASCII = "[^\\x00-\\x7F]";
/** A root, a first part and any later parts, each part by how it may start. */
const accountToken = (firstPart: string, laterPart: string) => {
  const rest = `(?:[A-Za-z0-9-]|${NON_ASCII})*`;
  return new RegExp(
    `^[\\p{Lu}\\p{Lt}\\p{Lo}]${rest}:${firstPart}${rest}(?::${laterPart}${rest})*$`,
    "u",
  );
};
// ZWNJ and ZWJ are format characters (`\p{Cf}`) that Persian and Indic
// words carry ("خانه‌ها"); both engines read them in an account, and the
// app's Open Account allows them (w21/192), so they are not refused (w21/649).
// Every other format and control character still is.
const NOT_IN_A_TOKEN = /(?![\u200c\u200d])[\s\p{C}]/u;

const TOKEN_RULES = {
  date: /^\d{4}-\d{2}-\d{2}$/,
  // Any capital letter, as both engines' grammars and `bea` take (w21/652).
  // `%` too: the engine reads it as a comment, so the parse hands it a stand-in
  // flag and reads `%` back (w31-routine/192; refused before, w21/650).
  flag: /^[*!&#?%A-Z]$/,
  "transaction flag": /^(?:[*!&#?%A-Z]|txn)$/,
  tag: /^[A-Za-z0-9_/.-]+$/,
  link: /^[A-Za-z0-9_/.-]+$/,
  // Any length, as Beancount 3's lexer and the engine read one; the
  // 24-character cap was Beancount 2's (w31-routine/378). A futures contract starts
  // with a slash (`/ESZ24`, w21/651), and stock's lexer and, since 0.25, the
  // engine take a digit or `'._-` before its first capital (`/6E`,
  // w31-routine/250, w6/m14).
  // Its first capital ends the run before it, so no length backtracks.
  currency: /^(?:\/[0-9'._-]*)?[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?$/,
  // Not `filename` or `lineno`: the parser sets them to where an entry is
  // written, and the renderer hides them, so a caller's own committed as
  // nothing with a success (w1/217). Two characters at least: the lexer's key
  // is `[a-z][A-Za-z0-9_-]+`, so a lone `k:` is `Invalid token` and, past this
  // guard, surfaced late as an unnamed parse error (w23-routine/237).
  "metadata key": /^(?!(?:filename|lineno)$)[a-z][A-Za-z0-9_-]+$/,
  account: accountToken(
    "[\\p{Lu}\\p{Lt}\\p{Lo}\\p{Nd}]",
    `(?:[A-Z0-9]|${NON_ASCII})`,
  ),
  /** The account of an `open`. */
  "new account": accountToken(
    "[\\p{Lu}\\p{Lt}\\p{Lo}0-9]",
    "[\\p{Lu}\\p{Lt}\\p{Lo}0-9]",
  ),
} as const;

type TokenKind = keyof typeof TOKEN_RULES;

/** What stock Beancount refuses in an account the lexer reads, where `kind` minds it. */
function accountProblem(
  kind: TokenKind,
  value: string,
): ReturnType<typeof stockAccountProblem> {
  if (kind !== "account" && kind !== "new account") return null;
  const problem = stockAccountProblem(value);
  return kind === "account" && problem === "first part" ? null : problem;
}

function isToken(kind: TokenKind, value: unknown): boolean {
  return (
    typeof value === "string" &&
    !NOT_IN_A_TOKEN.test(value) &&
    TOKEN_RULES[kind].test(value) &&
    accountProblem(kind, value) === null
  );
}

/**
 * Why stock Beancount refuses an account the lexer reads. The hosted check
 * reports a wrong root itself, but takes a first part that stock refuses.
 */
const STOCK_ACCOUNT_WHY = {
  root: ": stock Beancount reports it as an invalid account name, since a root is an uppercase letter followed by letters, digits or hyphens",
  "first part":
    ": stock Beancount reports it as an invalid account name, since the part after the root must start with an uppercase letter or a digit 0–9; a later part may also start with a caseless letter, as in Expenses:Food:食物",
} as const;

/**
 * The rules `TOKEN_RULES` holds for tags, links and flags, in words, as stock
 * Beancount 3.2.3's lexer reads them (w21/652, w21/653). The schemas carry no
 * pattern for these fields, to spare the MCP listing's bytes (w23-routine/033),
 * so the refusal is the one place a caller learns the rule (w31-routine/452).
 */
const TAG_RULE = "one or more of A–Z, a–z, 0–9, `-`, `_`, `/` and `.`";
const FLAG_RULE =
  "one character: `*` (cleared), `!` (pending), `&`, `#`, `?`, `%` or a capital letter A–Z";
const SIGIL = { tag: "#", link: "^" } as const;
/**
 * The currency and date rules, in words, for the same reason (w31-routine/453).
 * A currency is stock 3.2.3's lexer's (w31-routine/250, w6/m14). A date is the one
 * spelling a structured entry writes, though stock's lexer also reads
 * `2026/02/03` and `2026-2-3`.
 */
const CURRENCY_RULE =
  "starts with a capital letter A–Z, ends with a capital letter or a digit 0–9, and holds only those, `'`, `.`, `_` and `-`, as in USD or BRK.B; a futures contract starts with `/` and may hold those before its first capital, as in /ESZ24 or /6E";
const DATE_RULE =
  "YYYY-MM-DD, a four-digit year, a two-digit month and a two-digit day joined by `-`, as in 2026-02-03";
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;
/**
 * The account and metadata-key rules, in words, for the same reason
 * (w31-routine/672). An account part may hold any non-ASCII character past its
 * start, so the words limit ASCII only; how a part starts depends on the kind,
 * as `TOKEN_RULES` says.
 */
const ACCOUNT_RULE =
  "an account is a root and at least one more part, joined by colons, as in Expenses:Food:Coffee-Shop; it holds no space or control character, and of ASCII only letters, digits and `-`, so no `_`, `&`, `.`, `/`, apostrophe or parenthesis; the root is a capital letter followed by letters, digits or `-`";
const PART_START_RULE = {
  account:
    "the part after the root starts with a capital letter, a letter without case or a digit, and a later part with a capital letter A–Z, a digit 0–9 or any non-ASCII character",
  "new account":
    "the part after the root starts with a capital letter or a digit 0–9, and a later part may also start with a letter without case, as in Expenses:Food:食物",
} as const;
const METADATA_KEY_RULE =
  "starts with a lowercase letter a–z, then holds one or more of A–Z, a–z, 0–9, `-` and `_`, as in receipt-id";

/**
 * `value` with each part capitalized and a `-` for the spaces and `_` in it.
 * A root keeps its own: `open Assets:Bank` is no account `Open-Assets:Bank`.
 */
const accountSpelling = (value: string) =>
  value
    .split(":")
    .map((part, index) => {
      const trimmed = part.trim();
      const joined =
        index === 0 ? trimmed : trimmed.replace(/[\p{Zs}_-]+/gu, "-");
      return joined.replace(/^\p{Ll}/u, (letter) => letter.toUpperCase());
    })
    .join(":");

/** `value` in lowercase with a `-` for the spaces in it. */
const metadataKeySpelling = (value: string) =>
  value
    .trim()
    .replace(/[\p{Zs}-]+/gu, "-")
    .toLowerCase();

/** backend-v2 cuts a longer quoted value (its `ECHO_MAX`), and a cut spelling is a wrong one. */
const LONGEST_SPELLING = 120;

/** Names `spelling` as the rewrite, if it passes the check as a `kind` itself. */
const offer = (kind: TokenKind, spelling: string) =>
  spelling.length <= LONGEST_SPELLING && isToken(kind, spelling)
    ? `write it as ${JSON.stringify(spelling)}; `
    : "";

/** What a refusal of `value` as a `kind` adds to say why: nothing for a value that is no string. */
function refusalReason(kind: TokenKind, value: unknown): string {
  if (typeof value !== "string") return "";
  if (kind === "currency") {
    const capitals = value.toUpperCase();
    return PRINTABLE_ASCII.test(value) && isToken(kind, capitals)
      ? `: write it in capitals, ${JSON.stringify(capitals)}; a currency ${CURRENCY_RULE}`
      : `: a currency ${CURRENCY_RULE}`;
  }
  if (kind === "date") return `: a date is ${DATE_RULE}`;
  if (kind === "tag" || kind === "link") {
    const sigil = SIGIL[kind];
    return value.startsWith(sigil)
      ? `: drop the leading \`${sigil}\`, which the entry writes itself; a ${kind} is ${TAG_RULE}`
      : `: a ${kind} is ${TAG_RULE}, written without its \`${sigil}\``;
  }
  if (kind === "flag") return `: a posting flag is ${FLAG_RULE}`;
  if (kind === "transaction flag")
    return `: a transaction flag is \`txn\` (read as \`*\`) or ${FLAG_RULE}`;
  if (kind === "metadata key") {
    if (value === "filename" || value === "lineno")
      return ": it is reserved by the parser, which sets it to where the entry is written; use another key";
    if (/^[a-z]$/.test(value))
      return ": a metadata key needs at least two characters";
    return `: ${offer(kind, metadataKeySpelling(value))}a metadata key ${METADATA_KEY_RULE}`;
  }
  if (!NOT_IN_A_TOKEN.test(value) && TOKEN_RULES[kind].test(value)) {
    const problem = accountProblem(kind, value);
    if (problem !== null) return STOCK_ACCOUNT_WHY[problem];
  }
  return `: ${offer(kind, accountSpelling(value))}${ACCOUNT_RULE}; ${PART_START_RULE[kind]}`;
}

type Item = Record<string, unknown>;
const asItem = (value: unknown): Item =>
  value && typeof value === "object" ? (value as Item) : {};
const asList = (value: unknown): unknown[] =>
  Array.isArray(value) ? value : [];

/** Every unquoted token a wire row carries, with the field path a refusal names. */
function rowTokens(row: {
  type: string;
  item: unknown;
}): Array<[string, unknown, TokenKind]> {
  const item = asItem(row.item);
  const tokens: Array<[string, unknown, TokenKind]> = [];
  const add = (field: string, value: unknown, kind: TokenKind) => {
    if (value !== undefined && value !== null)
      tokens.push([field, value, kind]);
  };
  const addAll = (field: string, values: unknown, kind: TokenKind) =>
    asList(values).forEach((value, index) =>
      add(`${field}[${index}]`, value, kind),
    );
  const addAmount = (field: string, amount: unknown) =>
    add(`${field}.currency`, asItem(amount).currency, "currency");
  const addMetaKeys = (field: string, meta: unknown) =>
    Object.keys(asItem(meta)).forEach((key) =>
      add(`${field}.${key}`, key, "metadata key"),
    );

  add("date", item.date, "date");
  add("account", item.account, row.type === "open" ? "new account" : "account");
  // Every directive may carry metadata (w23-routine/m43); its keys are tokens too.
  addMetaKeys("meta", item.meta);
  switch (row.type) {
    case "transaction":
      add("flag", item.flag, "transaction flag");
      addAll("tags", item.tags, "tag");
      addAll("links", item.links, "link");
      asList(item.postings).forEach((value, index) => {
        const posting = asItem(value);
        const field = `postings[${index}]`;
        add(`${field}.account`, posting.account, "account");
        add(`${field}.flag`, posting.flag, "flag");
        if (posting.units) addAmount(`${field}.units`, posting.units);
        if (posting.price) addAmount(`${field}.price`, posting.price);
        if (posting.totalPrice)
          addAmount(`${field}.totalPrice`, posting.totalPrice);
        if (posting.cost) addAmount(`${field}.cost`, posting.cost);
        addMetaKeys(`${field}.meta`, posting.meta);
      });
      break;
    case "pad":
      add("sourceAccount", item.sourceAccount, "account");
      break;
    case "commodity":
      add("currency", item.currency, "currency");
      break;
    case "price":
      add("currency", item.currency, "currency");
      addAmount("amount", item.amount);
      break;
    case "balance":
      addAmount("amount", item.amount);
      break;
    case "open":
      addAll("currencies", item.currencies, "currency");
      break;
    case "document":
      addAll("tags", item.tags, "tag");
      addAll("links", item.links, "link");
      break;
    case "custom": {
      // A budget arrives as `custom "budget"` with its account, interval and
      // amount as values; a refusal names the field the caller sent.
      const budget = item.type === "budget";
      asList(item.values).forEach((value, index) => {
        const custom = asItem(value);
        if (custom.kind === "account")
          add(
            budget && index === 0 ? "account" : `values[${index}].value`,
            custom.value,
            "account",
          );
        if (custom.kind === "amount")
          add(
            budget && index === 2
              ? "amount.currency"
              : `values[${index}].currency`,
            custom.currency,
            "currency",
          );
      });
      break;
    }
  }
  return tokens;
}

/** Refuse a row whose unquoted tokens would not lex as what they claim to be. */
export function assertEntryTokens(
  rows: Array<{ type: string; item: unknown }>,
): void {
  rows.forEach((row, idx) => {
    for (const [field, value, kind] of rowTokens(row)) {
      if (!isToken(kind, value)) {
        // The app reads the kind off this text to say it in its own words.
        const noun = kind === "new account" ? "account" : kind;
        throw new BadUserInputError(
          `entry ${idx}: ${field} ${JSON.stringify(value)} is not a valid ${noun}${refusalReason(kind, value)}`,
          field,
        );
      }
    }
  });
}

/**
 * Control characters (`\p{Cc}`: C0, DEL and C1) other than tab, line feed and carriage return. A NUL in
 * a payee committed cleanly and then made the whole file unreadable to the
 * loader, which refuses binary data (w21/680).
 */
const CONTROL_CHARACTER = /(?![\t\n\r])\p{Cc}/u;

function describeControl(text: string): string {
  const char = CONTROL_CHARACTER.exec(text)![0];
  return `U+${char.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}`;
}

/** The path of the first string in `value` (a key or a value) that holds a control character. */
function findControl(value: unknown, path: string): [string, string] | null {
  if (typeof value === "string") {
    return CONTROL_CHARACTER.test(value)
      ? [path, describeControl(value)]
      : null;
  }
  if (Array.isArray(value)) {
    for (const [index, entry] of value.entries()) {
      const found = findControl(entry, `${path}[${index}]`);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (CONTROL_CHARACTER.test(key))
        return [`${path}.${key}`, describeControl(key)];
      const found = findControl(entry, path ? `${path}.${key}` : key);
      if (found) return found;
    }
  }
  return null;
}

/** Refuse a row whose text fields (payee, narration, metadata, …) hold a control character. */
export function assertNoControlCharacters(
  rows: Array<{ type: string; item: unknown }>,
): void {
  rows.forEach((row, idx) => {
    const found = findControl(row.item, "");
    if (found) {
      const field = found[0].replace(/^\./, "");
      throw new BadUserInputError(
        `entry ${idx}: ${field} contains the control character ${found[1]}, which the ledger cannot store as text`,
        field,
      );
    }
  });
}

interface LineView {
  readonly raw: string;
  readonly masked: string;
}

interface ClosedStringTail {
  readonly raw: string;
  readonly tail: string;
  readonly origin: "custom" | "dated" | "indented";
}

const CUSTOM_HEADER = new RegExp(
  String.raw`^${SOURCE_DATE}[ \t]*custom(?:[ \t]|")`,
  "u",
);

/**
 * Index right after the closing `"` of a multiline string that opened on an
 * earlier line, or `null` if the string stays open past `maskedLine`.
 */
function afterClosedString(maskedLine: string): number | null {
  for (let i = 0; i < maskedLine.length; i += 1) {
    if (maskedLine[i] === "\\") i += 1;
    else if (maskedLine[i] === '"') return i + 1;
  }
  return null;
}

/**
 * Non-empty lines of `text` that begin outside a quoted string, split into
 * column-zero lines and indented lines, plus any non-empty code trailing after
 * a closing `"` on a multiline string continuation line. Stray quotes are
 * masked as stock Beancount's lexer reads them so a stray quote (such as
 * `"Dell 27" Monitor"`) cannot hide a directive on a following line as string
 * content.
 */
function linesOutsideStrings(text: string): {
  topLevel: LineView[];
  indented: LineView[];
  closedStringTails: ClosedStringTail[];
} {
  const normalized = text.replace(/\r\n?/g, "\n");
  const rawLines = normalized.split("\n");
  const maskedLines = withStrayQuotesMasked(normalized).split("\n");
  const topLevel: LineView[] = [];
  const indented: LineView[] = [];
  const closedStringTails: ClosedStringTail[] = [];
  let inString = false;
  let stringOrigin: "custom" | "dated" | "indented" = "indented";
  for (let i = 0; i < rawLines.length; i += 1) {
    const raw = rawLines[i]!;
    const masked = maskedLines[i]!;
    const startsInString = inString;
    if (startsInString) {
      const closeEnd = afterClosedString(masked);
      if (closeEnd !== null) {
        const tail = masked.slice(closeEnd);
        if (tail.trim().length > 0) {
          closedStringTails.push({ raw, tail, origin: stringOrigin });
        }
      }
      inString = endsInsideString(masked, true);
      continue;
    }
    if (!isSkippedLine(masked)) {
      inString = endsInsideString(masked, false);
      if (inString) {
        stringOrigin = /^\s/.test(raw)
          ? "indented"
          : CUSTOM_HEADER.test(masked)
            ? "custom"
            : "dated";
      }
    }
    if (raw.trim().length === 0) continue;
    if (/^\s/.test(raw)) indented.push({ raw, masked });
    else topLevel.push({ raw, masked });
  }
  return { topLevel, indented, closedStringTails };
}

/**
 * Whether rendered entry text holds exactly one directive: one line that
 * starts at column zero outside a string, the rest indented or blank. A
 * defense behind `assertEntryTokens` for whatever it does not anticipate.
 */
export function isSingleDirective(text: string): boolean {
  return linesOutsideStrings(text).topLevel.length === 1;
}

const CONFIGURATION_KEYWORDS = new Set(["option", "plugin", "include"]);

/**
 * Refuse a declaration that stock Beancount and the hosted engine recover from
 * an indented line, a trailing token on a dated header or posting/metadata
 * line, or code after a closed multiline string (w31-routine/559,
 * w31-routine/566).
 */
function refuseRecoveredDeclaration(
  raw: string,
  inspected: string,
  stop: DeclarationStop | undefined,
  field: string,
  { allowDirective = false }: { allowDirective?: boolean } = {},
): void {
  if (stop === undefined) return;
  if (stop.kind === "statement") {
    const keyword = inspected.slice(stop.at, stop.keywordEnd);
    if (CONFIGURATION_KEYWORDS.has(keyword)) {
      throw new BadUserInputError(
        `\`${keyword}\` configures the ledger and is not an entry; change it with updateLedgerFiles: ${raw.trim()}`,
        field,
      );
    }
    throw new BadUserInputError(
      `${field} must be one dated directive: ${raw.trim()}`,
      field,
    );
  }
  if (!allowDirective) {
    throw new BadUserInputError(
      `${field} must be one dated directive: ${raw.trim()}`,
      field,
    );
  }
}

function assertNoIndentedRecoveries(
  indented: readonly LineView[],
  field: string,
  transaction: boolean,
  options?: { allowDirective?: boolean },
): void {
  for (const { raw, masked } of indented) {
    refuseRecoveredDeclaration(
      raw,
      masked,
      indentedLineRecovery(masked, transaction)?.stop,
      field,
      options,
    );
  }
}

function assertNoClosedStringTailRecoveries(
  tails: readonly ClosedStringTail[],
  field: string,
): void {
  for (const { raw, tail, origin } of tails) {
    const synthetic =
      origin === "indented"
        ? `  k: ""${tail}`
        : origin === "custom"
          ? `2026-01-01 custom ""${tail}`
          : `2026-01-01 * ""${tail}`;
    const stop =
      origin === "indented"
        ? indentedLineRecovery(synthetic, false)?.stop
        : datedLineStop(synthetic);
    refuseRecoveredDeclaration(raw, synthetic, stop, field);
  }
}

/**
 * A line that starts with a date as the lexer reads one: `2026-08-25`, and
 * also `2026/08/25` or `2026-8-25`, which a ledger converted from ledger-cli is
 * full of. The engine serves such an entry's slice since w31-routine/106, so an edit
 * starts from that text; reading only the dashed form refused it as no dated
 * directive at all and the clients told the user to indent postings that
 * already were (w31-routine/110).
 */
const DATED_LINE = new RegExp(
  String.raw`^(${SOURCE_DATE})(?:\s|(?=${DATED_HEADER_TOKEN}))`,
  "u",
);
const INDENTED_DATED_LINE = new RegExp(
  String.raw`^[ \t]+${SOURCE_DATE}(?:\s|(?=${DATED_HEADER_TOKEN}))`,
  "u",
);

/**
 * Refuse a control character in `text` unless `kept` holds it too. An entry
 * imported with one (an ESC from a CSV) could never be edited: its own slice,
 * sent back with a metadata change, was refused for a character the user can
 * neither see nor remove there (w21/816). A new one is still refused.
 */
export function assertNoNewControlCharacters(
  text: string,
  field: string,
  kept = "",
): void {
  const keptControls = new Set(
    [...kept].filter((char) => CONTROL_CHARACTER.test(char)),
  );
  const added = [...text].find(
    (char) => CONTROL_CHARACTER.test(char) && !keptControls.has(char),
  );
  if (added !== undefined) {
    throw new BadUserInputError(
      `${field} contains the control character ${describeControl(added)}, which the ledger cannot store as text`,
      field,
    );
  }
}

/**
 * Refuse replacement text for one entry unless it is exactly one dated
 * directive with its indented lines; comments may surround it. Spliced in
 * as-is, an `option` line or a second entry was committed and reported as
 * an update of the entry it replaced (w23-routine/036). With `controls: false` the
 * caller checks control characters itself, against the entry it replaces.
 */
export function assertSingleEntryText(
  text: string,
  field: string,
  { controls = true }: { controls?: boolean } = {},
): void {
  if (controls) assertNoNewControlCharacters(text, field);
  const { topLevel, indented, closedStringTails } = linesOutsideStrings(text);
  const directives = topLevel.filter(({ raw }) => !raw.startsWith(";"));
  if (directives.length === 0) {
    assertNoIndentedRecoveries(indented, field, false, {
      allowDirective: true,
    });
    // A space before the date reads as no entry at all, and the advice to
    // delete it would remove the transaction (w21/814).
    const indentedDate = text
      .split("\n")
      .find((line) => INDENTED_DATED_LINE.test(line));
    if (indentedDate !== undefined) {
      throw new BadUserInputError(
        `${field}'s date line is indented; a dated directive starts at column zero: ${indentedDate.trim()}`,
        field,
      );
    }
    throw new BadUserInputError(
      `${field} holds no entry; remove the entry with deleteEntrySource instead`,
      field,
    );
  }
  for (const { raw } of directives) {
    const keyword = /^([a-z]+)\b/.exec(raw)?.[1];
    if (keyword && CONFIGURATION_KEYWORDS.has(keyword)) {
      throw new BadUserInputError(
        `\`${keyword}\` configures the ledger and is not an entry; change it with updateLedgerFiles: ${raw.trim()}`,
        field,
      );
    }
    if (!DATED_LINE.test(raw)) {
      throw new BadUserInputError(
        `${field} must be one dated directive: ${raw.trim()}`,
        field,
      );
    }
  }
  if (directives.length > 1) {
    throw new BadUserInputError(
      `${field} holds ${directives.length} entries; edit them one at a time or use updateLedgerFiles`,
      field,
    );
  }
  const header = directives[0]!;
  refuseRecoveredDeclaration(
    header.raw,
    header.masked,
    datedLineStop(header.masked),
    field,
  );
  assertNoIndentedRecoveries(indented, field, opensTransaction(header.masked));
  assertNoClosedStringTailRecoveries(closedStringTails, field);
}

/**
 * Refuse single-entry text whose date line spells its date any way but
 * `YYYY-MM-DD`, naming the rewrite. The spelling loads, but checks that read
 * new entry text upstream of the engine read dashes only, so a slash-dated
 * budget or long amount would skip them; the dashed date loads the same (the
 * w31-routine/106 decision). The caller applies it only to text that changes the file,
 * so the entry's own slice sent back as served writes nothing (w31-routine/110).
 * backend-v2 matches this wording to attach its hint.
 */
export function assertDashedEntryDate(text: string, field: string): void {
  for (const { raw: line } of linesOutsideStrings(text).topLevel) {
    const written = DATED_LINE.exec(line)?.[1];
    if (written === undefined) continue;
    const dashed = sourceDateOf(written)!;
    if (written !== dashed) {
      throw new BadUserInputError(
        `${field} dates its entry ${written}; an entry edit takes YYYY-MM-DD: write ${written} as ${dashed}`,
        field,
      );
    }
  }
}
