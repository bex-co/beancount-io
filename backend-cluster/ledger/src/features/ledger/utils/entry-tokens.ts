import { SOURCE_DATE, sourceDateOf } from "@/foundation/rustledger/source-date";
import { stockAccountProblem } from "@/foundation/rustledger/stock-account-names";
import { BadUserInputError } from "@/shared/errors";

/**
 * The tokens a structured entry writes unquoted, checked against Beancount's
 * lexer rules before anything is rendered (w23-routine/033). Written raw, a newline in
 * a tag ended the entry and started directives the caller never sent, and the
 * projected bean-check passed because the smuggled text was valid Beancount.
 *
 * Non-ASCII is accepted wherever rustledger's lexer accepts it, so Unicode
 * account names keep working: a root starts with an uppercase, titlecase, or
 * caseless letter (`Lu`, `Lt`, `Lo`), each `:` sub-component starts with one
 * of those or an ASCII digit (`0-9` — non-ASCII `\p{Nd}` digits like `١` are
 * not accepted by rustledger as component starts and silently truncate `open`/
 * `close` to the parent account), and continuation characters allow any
 * non-ASCII code point other than whitespace or controls (w31-routine/082). An account
 * must also be one stock Beancount loads, as the check reports the rest
 * (w31-routine/251): a root `is_valid_root` takes, and a first part after it that
 * starts with an uppercase letter or a digit, so `Expenses:食物` is refused and
 * `Expenses:Food:食物` taken (w31-routine/252).
 * Tags and links are ASCII in both engines' lexers (`#café` read as `#caf`,
 * `#旅行` not at all), and a quoted flag (`'X`) is not Beancount syntax, so
 * neither is accepted (w21/653).
 */
const NON_ASCII = "[^\\x00-\\x7F]";
const ROOT_START = "[\\p{Lu}\\p{Lt}\\p{Lo}]";
const COMPONENT_START = "[\\p{Lu}\\p{Lt}\\p{Lo}0-9]";
const ACCOUNT = new RegExp(
  `^${ROOT_START}(?:[A-Za-z0-9-]|${NON_ASCII})*` +
    `(?::${COMPONENT_START}(?:[A-Za-z0-9-]|${NON_ASCII})*)+$`,
  "u",
);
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
  // with a slash (`/ESZ24`, w21/651). A digit right after it is valid
  // Beancount (`/6E`), but the hosted check reports it, as rustledger reads
  // `1 /6E` as one sixth of `E` (w31-routine/250), so the slash must be followed by a
  // letter.
  currency: /^\/?[A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?$/,
  // Not `filename` or `lineno`: the parser sets them to where an entry is
  // written, and the renderer hides them, so a caller's own committed as
  // nothing with a success (w1/217). Two characters at least: the lexer's key
  // is `[a-z][A-Za-z0-9_-]+`, so a lone `k:` is `Invalid token` and, past this
  // guard, surfaced late as an unnamed parse error (w23-routine/237).
  "metadata key": /^(?!(?:filename|lineno)$)[a-z][A-Za-z0-9_-]+$/,
  account: ACCOUNT,
} as const;

type TokenKind = keyof typeof TOKEN_RULES;

function isToken(kind: TokenKind, value: unknown): boolean {
  return (
    typeof value === "string" &&
    !NOT_IN_A_TOKEN.test(value) &&
    TOKEN_RULES[kind].test(value) &&
    (kind !== "account" || stockAccountProblem(value) === null)
  );
}

/**
 * Why stock Beancount refuses an account the lexer reads, which the hosted
 * check would then report on every line that writes it (w31-routine/251).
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
 * A currency is stock 3.2.3's lexer's, except that a futures contract's `/`
 * must be followed by a letter here (w31-routine/250). A date is the one
 * spelling a structured entry writes, though stock's lexer also reads
 * `2026/02/03` and `2026-2-3`.
 */
const CURRENCY_RULE =
  "starts with a capital letter A–Z, ends with a capital letter or a digit 0–9, and holds only those, `'`, `.`, `_` and `-`, as in USD or BRK.B; a futures contract puts `/` before one, as in /ESZ24";
const DATE_RULE =
  "YYYY-MM-DD, a four-digit year, a two-digit month and a two-digit day joined by `-`, as in 2026-02-03";
const PRINTABLE_ASCII = /^[\x20-\x7e]+$/;

/** What a refusal of `value` as a `kind` adds to say why, if anything. */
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
    return "";
  }
  if (
    kind === "account" &&
    !NOT_IN_A_TOKEN.test(value) &&
    TOKEN_RULES.account.test(value)
  ) {
    const problem = stockAccountProblem(value);
    if (problem !== null) return STOCK_ACCOUNT_WHY[problem];
  }
  return "";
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
  add("account", item.account, "account");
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
        throw new BadUserInputError(
          `entry ${idx}: ${field} ${JSON.stringify(value)} is not a valid ${kind}${refusalReason(kind, value)}`,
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

/** The lines of `text` that start at column zero outside a string. */
function topLevelLines(text: string): string[] {
  const lines: string[] = [];
  let inString = false;
  let lineStart = true;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i]!;
    if (lineStart && !inString && char !== "\n" && !/\s/.test(char)) {
      const end = text.indexOf("\n", i);
      lines.push(text.slice(i, end === -1 ? undefined : end));
    }
    lineStart = false;
    if (inString) {
      if (char === "\\") i += 1;
      else if (char === '"') inString = false;
      else if (char === "\n") lineStart = true;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === ";") {
      // A comment runs to the end of the line, quotes and all.
      while (i + 1 < text.length && text[i + 1] !== "\n") i += 1;
    } else if (char === "\n") lineStart = true;
  }
  return lines;
}

/**
 * Whether rendered entry text holds exactly one directive: one line that
 * starts at column zero outside a string, the rest indented or blank. A
 * defense behind `assertEntryTokens` for whatever it does not anticipate.
 */
export function isSingleDirective(text: string): boolean {
  return topLevelLines(text).length === 1;
}

const CONFIGURATION_KEYWORDS = new Set(["option", "plugin", "include"]);

/**
 * A line that starts with a date as the lexer reads one: `2026-08-25`, and
 * also `2026/08/25` or `2026-8-25`, which a ledger converted from ledger-cli is
 * full of. The engine serves such an entry's slice since w31-routine/106, so an edit
 * starts from that text; reading only the dashed form refused it as no dated
 * directive at all and the clients told the user to indent postings that
 * already were (w31-routine/110).
 */
const DATED_LINE = new RegExp(String.raw`^(${SOURCE_DATE})\s`, "u");
const INDENTED_DATED_LINE = new RegExp(
  String.raw`^[ \t]+${SOURCE_DATE}\s`,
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
  const directives = topLevelLines(text).filter(
    (line) => !line.startsWith(";"),
  );
  if (directives.length === 0) {
    // A space before the date reads as no entry at all, and the advice to
    // delete it would remove the transaction (w21/814).
    const indented = text
      .split("\n")
      .find((line) => INDENTED_DATED_LINE.test(line));
    if (indented !== undefined) {
      throw new BadUserInputError(
        `${field}'s date line is indented; a dated directive starts at column zero: ${indented.trim()}`,
        field,
      );
    }
    throw new BadUserInputError(
      `${field} holds no entry; remove the entry with deleteEntrySource instead`,
      field,
    );
  }
  for (const line of directives) {
    const keyword = /^([a-z]+)\b/.exec(line)?.[1];
    if (keyword && CONFIGURATION_KEYWORDS.has(keyword)) {
      throw new BadUserInputError(
        `\`${keyword}\` configures the ledger and is not an entry; change it with updateLedgerFiles: ${line.trim()}`,
        field,
      );
    }
    if (!DATED_LINE.test(line)) {
      throw new BadUserInputError(
        `${field} must be one dated directive: ${line.trim()}`,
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
  for (const line of topLevelLines(text)) {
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
