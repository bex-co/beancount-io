import { createHash } from "node:crypto";
import { posix } from "node:path";
import type {
  AmountValue,
  BeancountError,
  DirectiveJson,
  FileMap,
  PostingCostJson,
  PostingJson,
} from "@rustledger/wasm";
import { headerNarration, indexBlocks } from "./block-index";
import { checkRuns, type CheckRun } from "./check-runs";
import { unescapeStringLiteral } from "./custom-strings";
import { DIRECTIVE_SORT_ORDER } from "./entry-sort-order";
import {
  getDirectiveSourceLocation,
  isGeneratedDirective,
  isUnbookedDirective,
  isUncategorizedDirective,
} from "./plugins/provenance";
import {
  type Decimal,
  decimalText as pythonStr,
  divided,
  numberExpressions,
  postingDecimals,
  stockTokenAt,
} from "./posting-syntax-errors";
import { SOURCE_DATE, sourceDateOf } from "./source-date";
import {
  includeTraversalOrder,
  isTransactionBlock,
  PushScopes,
  stockLoadOrder,
} from "./source-slice";
import { withStockLines } from "./stock-lines";
import { blockFinder } from "./total-rounding";

type Transaction = Extract<DirectiveJson, { type: "transaction" }>;

/**
 * rustledger's `noduplicates` error, `Duplicate entry` since 0.25 (w6/m14),
 * which {@link reconcileDuplicateErrors} replaces.
 */
const DUPLICATE = /^Duplicate (?:transaction|entry): /u;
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
 * The directives besides transactions, which compare by their source text.
 * Stock compares every directive but a price; a second open, close or
 * commodity the ledger already refuses in its own words.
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

/** `str()` of a booked amount, as stock hashes a posting's units or price. */
const amountText = (amount: AmountValue | undefined) =>
  amount === undefined ? "None" : `${amount.number} ${amount.currency}`;

/**
 * A booked posting's cost as stock hashes it, `str()` of its `Cost`: the
 * per-unit number, currency, date and label booking gives it, so a lot's
 * date written out or a sale's `{}` reads as the lot it names. Two costs
 * share this text when stock's `str()` of them is one.
 */
function costText(cost: PostingCostJson | undefined): string {
  if (cost === undefined) return "None";
  const { number } = cost;
  const perUnit =
    number?.kind === "per_unit"
      ? number.value
      : number?.kind === "per_unit_from_total"
        ? number.per_unit
        : (number ?? null);
  return JSON.stringify([
    perUnit,
    cost.currency ?? null,
    cost.date ?? null,
    cost.label ?? null,
  ]);
}

/**
 * The number of the price stock's parser holds for a posting line, in fixed
 * point as `str()` of an amount prints it: a `@@` total divided by the line's
 * `|units|` in Python's `Decimal`, so `10 EUR @@ 11 USD` is `1.1` where the
 * engine's stream reads `1.10`, and `0` without units; `undefined` where the
 * line writes no price number.
 */
function stockPriceNumber(line: string): string | undefined {
  const read = postingDecimals(line);
  const price = read?.price;
  if (price?.number === undefined) return undefined;
  if (!price.total) return fixedPoint(price.number);
  const units = read!.units.number;
  if (units === undefined) return undefined;
  if (units.value.isZero()) return "0";
  const each = divided(price.number, {
    value: units.value.abs(),
    exponent: units.exponent,
  });
  return each === null ? undefined : fixedPoint(each);
}

/**
 * Stock's hash of a transaction, metadata aside: its date, flag (`txn` is
 * `*`), payee and narration, its tags (a `pushtag`'s among them) and links as
 * sets, and its postings as a set of each one's account, units, cost, price
 * and flag, so neither the order the postings, tags or links are written in
 * nor how a booked number is spelled counts (`stable_hash_namedtuple`). A
 * transaction whose booking failed is in stock's stream with no postings.
 * `price` writes each posting's price.
 */
function transactionHash(
  transaction: Transaction,
  price: (posting: PostingJson, index: number) => string,
): string {
  const postings = isUnbookedDirective(transaction) ? [] : transaction.postings;
  return stableHash([
    transaction.date,
    transaction.flag,
    transaction.payee ?? "None",
    transaction.narration ?? "",
    [...new Set(transaction.tags)].map(md5),
    [...new Set(transaction.links)].map(md5),
    postings.map((posting, index) =>
      stableHash([
        posting.account,
        amountText(posting.units),
        costText(posting.cost),
        posting.price === undefined ? "None" : price(posting, index),
        posting.flag ?? "None",
      ]),
    ),
  ]);
}

/**
 * Whether a transaction's header writes `transaction`'s flag, payee and
 * narration, as stock's lexer reads it.
 */
function writesHeader(text: string, transaction: Transaction): boolean {
  const tokens = headerTokens(text);
  const flag = tokens?.[1];
  if (flag === undefined) return false;
  const strings: string[] = [];
  for (const token of tokens!.slice(2)) {
    if (token.name !== "STRING") break;
    strings.push(stringValue(token));
  }
  const [payee, narration = ""] =
    strings.length === 2 ? strings : [undefined, strings[0]];
  return (
    (flag.name === "TXN" ? "*" : flag.text) === transaction.flag &&
    payee === transaction.payee &&
    narration === (transaction.narration ?? "")
  );
}

/** Where a transaction is written, and its postings' lines when they were read. */
interface Written {
  file: string;
  line: number;
  lines?: readonly string[];
}

/**
 * Where each of `transactions` is written: the first unclaimed block that
 * day, in include order, that writes its header and its postings
 * ({@link blockFinder}); for one no block writes so (booking failed), the
 * first unclaimed one with its narration. A copy a plugin made is at the
 * place of the entry it copies, when it carries one; `null` where none is
 * found.
 */
function writtenAt(
  transactions: readonly Transaction[],
  files: FileMap,
  entryPoint: string,
): Map<Transaction, Written | null> {
  const dates = new Set(transactions.map(({ date }) => date));
  const find = blockFinder(
    files,
    entryPoint,
    (date, block) => dates.has(date) && isTransactionBlock(block),
  );
  const found = new Map<Transaction, Written | null>();
  const claimed = new Set<string>();
  const left: Transaction[] = [];
  for (const transaction of transactions) {
    if (isGeneratedDirective(transaction)) continue;
    const at = find(transaction, (block) =>
      writesHeader(block.text, transaction),
    );
    if (at === null) {
      left.push(transaction);
      continue;
    }
    claimed.add(`${at.file}\u0000${at.line}`);
    found.set(transaction, {
      file: at.file,
      line: at.line,
      lines: at.lines.map(({ text }) => text),
    });
  }
  if (left.length > 0) {
    const index = indexBlocks(files);
    const day = new Map<string, Written[]>();
    for (const file of includeTraversalOrder(files, entryPoint)) {
      for (const block of index.blocks(file)) {
        const date = sourceDateOf(block.text);
        if (date === undefined || !dates.has(date)) continue;
        if (!isTransactionBlock(block)) continue;
        const line = block.startLine + 1;
        const narration = headerNarration(block);
        if (narration === undefined || claimed.has(`${file}\u0000${line}`)) {
          continue;
        }
        const key = `${date}\u0000${narration}`;
        const list = day.get(key);
        if (list === undefined) day.set(key, [{ file, line }]);
        else list.push({ file, line });
      }
    }
    for (const transaction of left) {
      const key = `${transaction.date}\u0000${transaction.narration ?? ""}`;
      const at = day.get(key)?.shift();
      if (at !== undefined) found.set(transaction, at);
    }
  }
  for (const transaction of transactions) {
    if (found.has(transaction)) continue;
    const source = getDirectiveSourceLocation(transaction);
    found.set(
      transaction,
      source ? { file: source.filename, line: source.lineno } : null,
    );
  }
  return found;
}

/** An entry `noduplicates` compares, where it sorts, what it compares by and its error. */
interface Compared {
  /** `null` for a balance check_drained made after close_tree's close. */
  file: string | null;
  line: number;
  date: string;
  rank: number;
  /** Its file's place in stock's load order. */
  loaded: number;
  seq: number;
  key: string;
  message: string;
}

/** Sorts after every entry whose place is known. */
const UNPLACED = Number.MAX_SAFE_INTEGER;

/**
 * The transactions of `entries` `noduplicates` can flag, compared as stock
 * compares them ({@link transactionHash}): only those whose fields but their
 * prices' numbers repeat another's are found in the source, where a `@@`
 * total's price is read. Stock leaves a transaction it cannot categorize out
 * of its stream. The engine's comparison read the postings in the order
 * written and a `@@` total as written, so a copy with its legs swapped, or
 * its price written per unit, read as healthy where bean-check refuses it;
 * and its error had no file or line where the text was spelled otherwise
 * (w31-routine/646).
 */
function comparedTransactions(
  entries: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
  loaded: ReadonlyMap<string, number>,
): Compared[] {
  const transactions = entries.filter(
    (entry): entry is Transaction =>
      entry.type === "transaction" && !isUncategorizedDirective(entry),
  );
  const coarse = new Map<Transaction, string>();
  const counts = new Map<string, number>();
  for (const transaction of transactions) {
    const key = transactionHash(
      transaction,
      (posting) => `@ ${posting.price!.currency}`,
    );
    coarse.set(transaction, key);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const candidates = transactions.filter(
    (transaction) => counts.get(coarse.get(transaction)!)! > 1,
  );
  if (candidates.length === 0) return [];
  const written = writtenAt(candidates, files, entryPoint);
  return candidates.map((transaction, seq): Compared => {
    const at = written.get(transaction) ?? null;
    return {
      file: at?.file ?? null,
      line: at?.line ?? UNPLACED,
      date: transaction.date,
      rank: 0,
      loaded: at === null ? UNPLACED : (loaded.get(at.file) ?? UNPLACED),
      seq,
      key: transactionHash(transaction, (posting, index) => {
        const line = at?.lines?.[index];
        const number = line === undefined ? undefined : stockPriceNumber(line);
        return number === undefined
          ? amountText(posting.price)
          : `${number} ${posting.price!.currency}`;
      }),
      message: `Duplicate transaction: ${transaction.date} "${transaction.narration ?? ""}"`,
    };
  });
}

/**
 * `noduplicates` flags every directive but a price that repeats an earlier one
 * (`hash_entries`, metadata aside), on the later copy. The engine compared
 * transactions only, so a duplicated balance, note or event read as healthy
 * where bean-check refuses it (w21/847), and a custom (a budget among them),
 * query, pad or document too (w31-routine/373). Each compares by the fields
 * stock hashes ({@link fieldsHash}, {@link comparedTransactions}). Files go
 * in stock's load order. A transaction's error keeps the engine's words; for
 * the rest, Beancount's own wording prints both entries' internals, so this
 * names the type and the repeated line. A run after `check_drained` compares
 * its zero balances too, each on its close's line, so a written `0` balance
 * the day after a close repeats one (w31-routine/205).
 */
export function duplicateEntryErrors(
  files: FileMap,
  entryPoint: string,
  directives: readonly DirectiveJson[] = [],
): BeancountError[] {
  const runs = checkRuns("noduplicates", directives, files, entryPoint);
  if (runs.length === 0) return [];
  const index = indexBlocks(files);
  const order = stockLoadOrder(files, entryPoint);
  const loaded = new Map(order.map((file, at) => [file, at]));
  // Beancount compares the sorted entries (date, type rank, line, then the
  // order it loaded their files, breadth first), so the copy it flags is the
  // later one by that order, whichever file it is in.
  const found: Compared[] = [];
  for (const file of order) {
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
        loaded: loaded.get(file)!,
        seq: found.length,
        key,
        message: `Duplicate entry: ${kind[0]!.toUpperCase()}${kind.slice(1)}: ${identity(block.text)}`,
      });
    }
  }
  // check_drained and close_tree change no transaction: every run reads the
  // same ones.
  found.push(
    ...comparedTransactions(runs[0]!.entries, files, entryPoint, loaded),
  );
  const repeats = (entries: Compared[]) => {
    entries.sort(
      (a, b) =>
        (a.date < b.date ? -1 : a.date > b.date ? 1 : 0) ||
        a.rank - b.rank ||
        a.line - b.line ||
        a.loaded - b.loaded ||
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
    [...drained].map(([balance, at]): Compared => ({
      file: at?.file ?? null,
      line: at?.line ?? 0,
      date: balance.date,
      rank: -1,
      loaded: -1,
      seq: -1,
      key: balanceHash(
        balance.date,
        balance.account,
        `0 ${balance.amount.currency}`,
        "None",
      ),
      message: `Duplicate entry: Balance: ${balance.date} balance ${balance.account} 0 ${balance.amount.currency}`,
    }));
  // Each run reports again, as bean-check does for a plugin declared twice.
  return runs
    .flatMap(({ drained }) =>
      drained.size === 0 ? written : repeats([...found, ...madeBy(drained)]),
    )
    .map((entry): BeancountError => ({
      message: entry.message,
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

/**
 * `errors` with the engine's `noduplicates` errors, `Duplicate entry: <date>
 * "<narration>"`, replaced by stock's ({@link duplicateEntryErrors}), so a
 * copy the engine also caught is reported once. A transaction's keeps the
 * words 0.24 gave it, `Duplicate transaction`, which the write gate matches
 * in any file.
 */
export function reconcileDuplicateErrors(
  errors: readonly BeancountError[],
  directives: readonly DirectiveJson[],
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  return [
    ...errors.filter((error) => !DUPLICATE.test(error.message)),
    ...duplicateEntryErrors(files, entryPoint, directives),
  ];
}
