import { createHash } from "node:crypto";
import { posix } from "node:path";
import type { BeancountError, DirectiveJson, FileMap } from "@rustledger/wasm";
import { indexBlocks } from "./block-index";
import { checkRuns, type CheckRun } from "./check-runs";
import { unescapeStringLiteral } from "./custom-strings";
import { DIRECTIVE_SORT_ORDER } from "./entry-sort-order";
import {
  type Decimal,
  decimalText as pythonStr,
  numberExpressions,
  stockTokenAt,
} from "./posting-syntax-errors";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import { PushScopes, stockLoadOrder } from "./source-slice";
import { withStockLines } from "./stock-lines";

/** rustledger's `noduplicates` error, raised for each later copy. */
const DUPLICATE = withStockLines(
  /^Duplicate transaction: (\d{4}-\d{2}-\d{2}) "(.*)"$/u,
);
/** A comment after a blank. */
const COMMENT = withStockLines(/\s;.*$/u);
/**
 * A metadata line, which Beancount leaves out when it compares entries: its
 * lexer's key, with the value straight after the colon or not (`source:"bank"`,
 * w31-routine/627). A one-letter key is no key to it, but an invalid token.
 */
const METADATA = /^\s+[a-z][A-Za-z0-9_-]+:/u;

/** A date at the start of a block, any spelling the lexer reads (w31-routine/107). */
const LEADING_DATE = new RegExp(String.raw`^${SOURCE_DATE}(?!\d)`, "u");

/**
 * A block's lines as entries compare: no metadata, comments or blank lines,
 * and its date as the engine reports it, so `2026/09/01` repeats `2026-09-01`.
 */
const comparedLines = (text: string) =>
  text
    .replace(LEADING_DATE, (date) => sourceDateOf(date)!)
    .split("\n")
    .filter((line) => !METADATA.test(line))
    .map((line) => line.replace(COMMENT, "").trim())
    .filter((line) => line !== "" && !line.startsWith(";"));

const oneLine = (lines: readonly string[]) =>
  lines.join("\n").replace(/\s+/gu, " ");

/** A block's text as entries compare: {@link comparedLines}, its spacing collapsed. */
const identity = (text: string) => oneLine(comparedLines(text));

/**
 * A transaction's text as the engine compares it: {@link identity}, with each
 * number of a posting line as its value, so `-01.00`, `+1.00` and
 * `-(0.50+0.50)` repeat `-1.00` and `-1.0` does not (w31-routine/627).
 */
function transactionIdentity(text: string): string {
  const [header = "", ...lines] = comparedLines(text);
  return oneLine([header, ...lines.map(withNumberValues)]);
}

/**
 * Puts each `noduplicates` error on the copy it is about, as bean-check does:
 * the day's transactions with that narration that repeat an earlier one, in
 * turn. The engine raised them without a location, so the Notifications row
 * could not be opened (w21/740). Its wording is kept: Beancount's prints both
 * entries' internals.
 *
 * Beancount reads a day's transactions by line, then in the order it loaded
 * their files (`entry_sortkey`), whatever file they are in. Read in include
 * order, a copy in an included file on a lower line than one in `main.bean`
 * took the error from the copy bean-check flags, and lines written above the
 * earlier copy moved it between files (w31-routine/374).
 *
 * Copies compare by {@link transactionIdentity}. Both stock and the engine
 * compare a posting after booking fills it in, so a copy that writes out the
 * amount another copy leaves blank does not match here, and its error keeps no
 * location.
 */
export function locateDuplicateErrors(
  errors: readonly BeancountError[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  if (!errors.some((error) => DUPLICATE.test(error.message))) {
    return [...errors];
  }
  const index = indexBlocks(files);
  const order = stockLoadOrder(files, entryPoint);
  const copies = new Map<string, { file: string; line: number }[]>();
  const copiesOf = (date: string, narration: string) => {
    const key = `${date}\u0000${narration}`;
    const cached = copies.get(key);
    if (cached !== undefined) return cached;
    const day: { file: string; line: number; rank: number; text: string }[] =
      [];
    order.forEach((file, rank) => {
      for (const block of index.blocks(file)) {
        const header = block.text.split("\n", 1)[0]!;
        if (
          sourceDateOf(header) !== date ||
          !header.includes(`"${narration}"`)
        ) {
          continue;
        }
        const line = block.startLine + 1;
        day.push({ file, line, rank, text: transactionIdentity(block.text) });
      }
    });
    day.sort((a, b) => a.line - b.line || a.rank - b.rank);
    const seen = new Set<string>();
    const found = day.filter(({ text }) => {
      if (seen.has(text)) return true;
      seen.add(text);
      return false;
    });
    copies.set(key, found);
    return found;
  };
  return errors.map((error) => {
    const duplicate = DUPLICATE.exec(error.message);
    if (duplicate === null || error.file !== null) return error;
    const at = copiesOf(duplicate[1]!, duplicate[2]!).shift();
    return at ? { ...error, file: at.file, line: at.line, column: 1 } : error;
  });
}

/**
 * The directives besides transactions the engine does not compare. Stock
 * compares every directive but a price; a second open, close or commodity the
 * ledger already refuses in its own words.
 */
const OTHER_DUPLICATES = new RegExp(
  String.raw`^${SOURCE_DATE}\s+(balance|note|event|custom|query|pad|document)\s`,
  "u",
);

/** What stock's lexer skips between two tokens on a line: a `\r` is one. */
const LEXER_SPACE = /[ \t\r]*/y;

interface Token {
  name: string;
  text: string;
}

/**
 * A directive's header as stock's lexer reads it, up to its comment or its
 * line's end (a string may span lines); `undefined` at a token that does not
 * read, a syntax error stock drops the directive for.
 */
function headerTokens(text: string): Token[] | undefined {
  const tokens: Token[] = [];
  let at = 0;
  for (;;) {
    LEXER_SPACE.lastIndex = at;
    at += LEXER_SPACE.exec(text)![0].length;
    const char = text[at];
    if (char === undefined || char === "\n" || char === ";") return tokens;
    const token = stockTokenAt(text, at, false);
    if (token === undefined) return undefined;
    tokens.push({ name: token.name, text: text.slice(at, token.end) });
    at = token.end;
  }
}

const md5 = (text: string) =>
  createHash("md5").update(text, "utf8").digest("hex");

/**
 * Stock's `stable_hash_namedtuple` with the metadata left out: each field's
 * `str()` fed in turn with nothing between them, a list's or a set's elements
 * hashed and fed sorted. The type is no field, so `pad A B` repeats `event
 * "A" "B"` of the same day, and `event "ab" "c"` repeats `event "a" "bc"`, as
 * bean-check 3.2.3 says.
 */
function stableHash(fields: readonly (string | readonly string[])[]): string {
  const hash = createHash("md5");
  for (const field of fields) {
    const parts = typeof field === "string" ? [field] : [...field].sort();
    for (const part of parts) hash.update(part, "utf8");
  }
  return hash.digest("hex");
}

const stringValue = (token: Token) =>
  unescapeStringLiteral(token.text.slice(1, -1));

/** A number as Python's `Decimal` keeps it: no commas, leading zeros or bare point. */
const decimalText = (number: string) =>
  number
    .replace(/,/gu, "")
    .replace(/^0+(?=\d)/u, "")
    .replace(/\.$/u, "");

/** Python's `str()` of each custom value's type, its `ValueType.dtype`. */
const DTYPES: Record<string, string> = {
  STRING: "<class 'str'>",
  DATE: "<class 'datetime.date'>",
  BOOL: "<class 'bool'>",
  ACCOUNT: "<AccountDummy>",
  NUMBER: "<class 'decimal.Decimal'>",
  AMOUNT: "<class 'beancount.core.amount.Amount'>",
};
/** A custom value that is one token, as Python's `str()` writes it. */
const ONE_TOKEN_VALUES: Record<string, (token: Token) => string | undefined> = {
  STRING: stringValue,
  DATE: (token) => sourceDateOf(token.text),
  BOOL: (token) => (token.text === "TRUE" ? "True" : "False"),
  ACCOUNT: (token) => token.text,
};
const OPERATORS = new Set(["PLUS", "MINUS", "ASTERISK", "SLASH"]);

/**
 * The number expression stock's grammar reads from `tokens[at]`, and the
 * index after it; `undefined` where none reads. Stock computes it; this keeps
 * it as written, so `1+1` and `2` read apart where stock holds them one, and
 * two copies of one expression still match.
 */
function numberExpression(
  tokens: readonly Token[],
  at: number,
): { text: string; end: number } | undefined {
  let text = "";
  let depth = 0;
  let operand = true;
  let index = at;
  for (; index < tokens.length; index += 1) {
    const { name, text: written } = tokens[index]!;
    if (operand && name === "NUMBER") {
      text += decimalText(written);
      operand = false;
    } else if (operand && (name === "PLUS" || name === "MINUS")) {
      text += written;
    } else if (operand && name === "LPAREN") {
      text += written;
      depth += 1;
    } else if (operand) {
      return undefined;
    } else if (name === "RPAREN" && depth > 0) {
      text += written;
      depth -= 1;
    } else if (OPERATORS.has(name)) {
      text += written;
      operand = true;
    } else {
      break;
    }
  }
  return operand || depth > 0 ? undefined : { text, end: index };
}

/**
 * The number expression stock's grammar reads from `tokens[at]`, evaluated
 * as its parser does with Python's `Decimal`, and the index after it;
 * `undefined` where none reads or it divides by zero.
 */
function evaluated(
  tokens: readonly Token[],
  at: number,
): { value: Decimal; end: number } | undefined {
  const read = numberExpression(tokens, at);
  if (read === undefined) return undefined;
  const text = tokens
    .slice(at, read.end)
    .map((token) => token.text)
    .join(" ");
  const [expression, ...more] = numberExpressions(text);
  return expression?.end === text.length && more.length === 0
    ? { value: expression.value, end: read.end }
    : undefined;
}

/** A `Decimal` as `str(Amount)` prints it, in fixed point: `1E+2` is `100`. */
const fixedPoint = ({ value, exponent }: Decimal) =>
  value.toFixed(Math.max(0, -exponent));

/**
 * A line with each number expression written as its value in fixed point,
 * its tokens one space apart; the line as it is where a token does not read.
 */
function withNumberValues(line: string): string {
  const tokens = headerTokens(line);
  if (tokens === undefined) return line;
  const written: string[] = [];
  for (let at = 0; at < tokens.length;) {
    const number = evaluated(tokens, at);
    written.push(number ? fixedPoint(number.value) : tokens[at]!.text);
    at = number?.end ?? at + 1;
  }
  return written.join(" ");
}

/**
 * Stock's hash of a balance, metadata aside: its date, account, `str()` of
 * its amount and of its tolerance (`None` when it has none).
 */
const balanceHash = (
  date: string,
  account: string,
  amount: string,
  tolerance: string,
) => stableHash([date, account, amount, tolerance]);

/**
 * A balance's `amount_tolerance` from `tokens[at]`, a number expression, an
 * optional `~` and another, then a currency, as {@link balanceHash} reads it;
 * `undefined` where its grammar reads none, or reads more after it.
 */
function amountTolerance(
  tokens: readonly Token[],
  at: number,
): { amount: string; tolerance: string } | undefined {
  const amount = evaluated(tokens, at);
  if (amount === undefined) return undefined;
  let end = amount.end;
  let tolerance = "None";
  if (tokens[end]?.name === "TILDE") {
    const read = evaluated(tokens, end + 1);
    if (read === undefined) return undefined;
    // `str()` of a `Decimal`, not of an amount: `1E+2` stays `1E+2`.
    tolerance = pythonStr(read.value);
    end = read.end;
  }
  const currency = tokens[end];
  if (
    (currency?.name !== "CURRENCY" && currency?.name !== "CAPITAL") ||
    end + 1 !== tokens.length
  ) {
    return undefined;
  }
  return {
    amount: `${fixedPoint(amount.value)} ${currency.text}`,
    tolerance,
  };
}

/**
 * A custom directive's values from `tokens[at]`, each hashed as stock hashes
 * its `ValueType(value, dtype)`, or `undefined` where its grammar reads none
 * there. A number followed by a currency is an amount.
 */
function customValues(
  tokens: readonly Token[],
  at: number,
): string[] | undefined {
  const values: string[] = [];
  let index = at;
  while (index < tokens.length) {
    const token = tokens[index]!;
    const value = ONE_TOKEN_VALUES[token.name]?.(token);
    if (value !== undefined) {
      values.push(md5(value + DTYPES[token.name]!));
      index += 1;
      continue;
    }
    const number = numberExpression(tokens, index);
    if (number === undefined) return undefined;
    const currency = tokens[number.end];
    if (currency?.name === "CURRENCY" || currency?.name === "CAPITAL") {
      values.push(md5(`${number.text} ${currency.text}${DTYPES.AMOUNT}`));
      index = number.end + 1;
    } else {
      values.push(md5(number.text + DTYPES.NUMBER));
      index = number.end;
    }
  }
  return values;
}

/**
 * A document's file as stock names it: a relative path joined to the folder
 * of the file that declares it and normalized (`path.abspath`), so
 * `./a.pdf` in `main.bean` and `../a.pdf` in `sub/b.bean` name one file,
 * while `a.pdf` in each of two folders names two; an absolute one as written.
 * A resolved path is marked so it never reads as an absolute one.
 */
const documentPath = (written: string, file: string) =>
  posix.isAbsolute(written)
    ? written
    : `\u0000${posix
        .normalize(posix.join(posix.dirname(file), written))
        .replace(/\/+$/u, "")}`;

/**
 * What `noduplicates` compares a balance, note, event, query, pad, document or
 * custom directive by: stock's `hash_entry(entry, exclude_meta=True)` over the
 * fields its header holds (w31-routine/373). A balance's numbers are their
 * values, so `049.75`, `+49.75`, `(49+0.75)` repeat `49.75`, `50.` repeats
 * `50`, and `49.750` does not (w31-routine/627). A note's and a document's
 * tags and links are sets, the tags a `pushtag` holds there among them, and a
 * custom directive's values a list compared in any order (none is `None`).
 * `undefined` where stock's grammar does not read the header, which drops the
 * directive.
 */
function fieldsHash(
  kind: string,
  text: string,
  file: string,
  pushedTags: readonly string[],
): string | undefined {
  const tokens = headerTokens(text);
  if (
    tokens === undefined ||
    tokens[0]?.name !== "DATE" ||
    tokens[1]?.name !== kind.toUpperCase()
  ) {
    return undefined;
  }
  const date = sourceDateOf(tokens[0].text)!;
  const [first, second, ...rest] = tokens.slice(2);
  const two = (name: string) =>
    first?.name === name && second?.name === name && rest.length === 0;
  switch (kind) {
    case "balance": {
      if (first?.name !== "ACCOUNT") return undefined;
      const read = amountTolerance(tokens, 3);
      return read && balanceHash(date, first.text, read.amount, read.tolerance);
    }
    case "pad":
      return two("ACCOUNT")
        ? stableHash([date, first!.text, second!.text])
        : undefined;
    case "event":
    case "query":
      return two("STRING")
        ? stableHash([date, stringValue(first!), stringValue(second!)])
        : undefined;
    case "note":
    case "document": {
      if (first?.name !== "ACCOUNT" || second?.name !== "STRING") {
        return undefined;
      }
      const tags = new Set(pushedTags);
      const links = new Set<string>();
      for (const token of rest) {
        if (token.name === "TAG") tags.add(token.text.slice(1));
        else if (token.name === "LINK") links.add(token.text.slice(1));
        else return undefined;
      }
      const written = stringValue(second);
      return stableHash([
        date,
        first.text,
        kind === "note" ? written : documentPath(written, file),
        [...tags].map(md5),
        [...links].map(md5),
      ]);
    }
    case "custom": {
      if (first?.name !== "STRING") return undefined;
      const values = customValues(tokens, 3);
      if (values === undefined) return undefined;
      return stableHash([
        date,
        stringValue(first),
        values.length === 0 ? "None" : values,
      ]);
    }
    default:
      return undefined;
  }
}

/** An entry `noduplicates` compares, where it sorts, what it compares by and its text. */
interface Compared {
  /** `null` for a balance check_drained made after close_tree's close. */
  file: string | null;
  line: number;
  date: string;
  rank: number;
  seq: number;
  kind: string;
  key: string;
  text: string;
}

/**
 * `noduplicates` flags every directive but a price that repeats an earlier one
 * (`hash_entries`, metadata aside), on the later copy. The engine compares
 * transactions only, so a duplicated balance, note or event read as healthy
 * where bean-check refuses it (w21/847), and a custom (a budget among them),
 * query, pad or document too (w31-routine/373). Each compares by the fields
 * stock hashes ({@link fieldsHash}). Files go in stock's load order;
 * Beancount's own wording prints both entries' internals, so this names the
 * type and the repeated line. A run after
 * `check_drained` compares its zero balances too, each on its close's line,
 * so a written `0` balance the day after a close repeats one (w31-routine/205).
 */
export function duplicateEntryErrors(
  files: FileMap,
  entryPoint: string,
  directives: readonly DirectiveJson[] = [],
): BeancountError[] {
  const runs = checkRuns("noduplicates", directives, files, entryPoint);
  if (runs.length === 0) return [];
  const index = indexBlocks(files);
  // Beancount compares the sorted entries (date, type rank, line, then the
  // order it loaded their files, breadth first), so the copy it flags is the
  // later one by that order, whichever file it is in.
  const found: Compared[] = [];
  for (const file of stockLoadOrder(files, entryPoint)) {
    // A file's pushed tags tag its own notes and documents, no included file's.
    const scopes = new PushScopes();
    for (const block of index.blocks(file)) {
      if (scopes.apply(block.text)) continue;
      const kind = OTHER_DUPLICATES.exec(block.text)?.[1];
      if (kind === undefined) continue;
      const key = fieldsHash(kind, block.text, file, scopes.tags);
      if (key === undefined) continue;
      found.push({
        file,
        line: block.startLine + 1,
        date: sourceDateOf(block.text)!,
        rank: DIRECTIVE_SORT_ORDER[kind as DirectiveJson["type"]] ?? 0,
        seq: found.length,
        kind,
        key,
        text: identity(block.text),
      });
    }
  }
  const repeats = (entries: Compared[]) => {
    entries.sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        a.rank - b.rank ||
        a.line - b.line ||
        a.seq - b.seq,
    );
    const seen = new Set<string>();
    return entries.filter((entry) => {
      if (seen.has(entry.key)) return true;
      seen.add(entry.key);
      return false;
    });
  };
  const written = repeats([...found]);
  /** check_drained's zero balances, on their close's line. */
  const madeBy = (drained: CheckRun["drained"]) =>
    [...drained].map(([balance, at]): Compared => {
      const text = `${balance.date} balance ${balance.account} 0 ${balance.amount.currency}`;
      return {
        file: at?.file ?? null,
        line: at?.line ?? 0,
        date: balance.date,
        rank: -1,
        seq: -1,
        kind: "balance",
        key: balanceHash(
          balance.date,
          balance.account,
          `0 ${balance.amount.currency}`,
          "None",
        ),
        text,
      };
    });
  // Each run reports again, as bean-check does for a plugin declared twice.
  return runs
    .flatMap(({ drained }) =>
      drained.size === 0 ? written : repeats([...found, ...madeBy(drained)]),
    )
    .map((entry): BeancountError => ({
      message: `Duplicate entry: ${entry.kind[0]!.toUpperCase()}${entry.kind.slice(1)}: ${entry.text}`,
      code: "PLUGIN",
      phase: "plugin",
      hint: null,
      file: entry.file,
      line: entry.file === null ? null : entry.line,
      column: entry.file === null ? null : 1,
      end_line: null,
      end_column: null,
      severity: "error",
    }));
}
