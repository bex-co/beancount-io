/**
 * What can be completed at a place in a Beancount file, and what the file
 * itself offers. Plain text in, plain data out; Monaco's side is
 * `monaco-beancount-completion.ts`.
 */

import { ACCOUNT } from "./beancount-token-patterns";

type CompletionKind =
  | "account"
  | "payee"
  | "narration"
  | "currency"
  | "tag"
  | "link"
  /** A directive's keyword, after its date. */
  | "directive"
  /** The start of an entry, at the line's first column. */
  | "entry";

interface CompletionTarget {
  kind: CompletionKind;
  /** What is typed so far. */
  typed: string;
  /** The rest of the same word or string, after the caret. */
  rest: string;
}

const DATE = String.raw`\d{4}-\d{2}-\d{2}`;
const FLAG = String.raw`(?:txn|[*!&#?%A-Z])`;
const ACCOUNT_DIRECTIVE = new RegExp(
  `^${DATE}\\s+(?:(?:open|close|balance|note|document)\\s+|pad\\s+(?:\\S+\\s+)?)(\\S*)$`,
);
const CURRENCY_DIRECTIVE = new RegExp(
  `^${DATE}\\s+(?:(?:price|commodity)\\s+|open\\s+\\S+\\s+(?:[^\\s",]+,\\s*)*)([^\\s",]*)$`,
);
const KEYWORD = new RegExp(`^${DATE}\\s+([a-z]*)$`);
const TRANSACTION = new RegExp(`^${DATE}\\s+${FLAG}(?:\\s|$)`);
/** A number (or a closed expression), a space, then a currency. */
const AFTER_NUMBER = /(?:[\d.]|\))\s+([A-Za-z][A-Za-z0-9'._-]*)?$/;
/** An indented account, after a posting's optional flag. */
const POSTING = /^\s+(?:[*!&#?%]\s*|[A-Z]\s+)?([^\s"]*)$/;
const METADATA_KEY = /^[a-z][\w-]*:/;
const TAG_OR_LINK = /(?:^|\s)([#^])([\w\-/.]*)$/;

/**
 * What can be completed at `column` (0-based) of `line`, or null: inside a
 * comment, an amount, metadata or any other string, nothing is offered.
 */
export function completionTarget(
  line: string,
  column: number,
): CompletionTarget | null {
  const before = line.slice(0, column);
  const after = line.slice(column);

  // Strings closed before the caret, and where an open one starts.
  let closed = 0;
  let open = -1;
  for (let i = 0; i < before.length; i += 1) {
    const char = before[i];
    if (open >= 0) {
      if (char === "\\") i += 1;
      else if (char === '"') {
        open = -1;
        closed += 1;
      }
    } else if (char === '"') open = i;
    else if (char === ";") return null;
  }

  if (open >= 0) {
    if (!TRANSACTION.test(before) || closed > 1) return null;
    return {
      kind: closed === 0 ? "payee" : "narration",
      typed: before.slice(open + 1),
      rest: /^(?:[^"\\]|\\.)*(?=")/.exec(after)?.[0] ?? "",
    };
  }

  const at = (kind: CompletionKind, typed: string): CompletionTarget => ({
    kind,
    typed,
    rest: /^[^\s",;]*/.exec(after)?.[0] ?? "",
  });

  if (/^[a-z]+$/.test(before) || /^\d[\d-]{0,9}$/.test(before)) {
    return at("entry", before);
  }
  const keyword = KEYWORD.exec(before);
  if (keyword) return at("directive", keyword[1]!);
  if (TRANSACTION.test(before)) {
    const mark = TAG_OR_LINK.exec(before);
    return mark ? at(mark[1] === "#" ? "tag" : "link", mark[2]!) : null;
  }
  const account = ACCOUNT_DIRECTIVE.exec(before);
  if (account) return at("account", account[1]!);
  const posting = POSTING.exec(before);
  if (posting) {
    const typed = posting[1]!;
    const bareKey = METADATA_KEY.exec(typed)?.[0] === typed;
    return bareKey ? null : at("account", typed);
  }
  if (METADATA_KEY.test(before.trimStart())) return null;
  const currency = AFTER_NUMBER.exec(before) ?? CURRENCY_DIRECTIVE.exec(before);
  return currency ? at("currency", currency[1] ?? "") : null;
}

/** How often the file uses each name, most useful first when offered. */
export interface FileVocabulary {
  account: Map<string, number>;
  payee: Map<string, number>;
  narration: Map<string, number>;
  currency: Map<string, number>;
  tag: Map<string, number>;
  link: Map<string, number>;
}

/** An account at the start of a word, after a posting's flag at most. */
const ACCOUNT_NAME = new RegExp(
  String.raw`(?<=(?:^|[ \t])[*!&?%]?)${ACCOUNT}`,
  "gu",
);
const AMOUNT_CURRENCY = /\d\s+([A-Z](?:[A-Z0-9'._-]*[A-Z0-9])?)(?![\w'])/g;
const STRING = /"((?:[^"\\]|\\.)*)"/g;

/**
 * The names a file's entries use. `skipLine` (1-based) is the line being
 * typed, whose half-written name is not one.
 */
export function fileVocabulary(text: string, skipLine = 0): FileVocabulary {
  const vocabulary: FileVocabulary = {
    account: new Map(),
    payee: new Map(),
    narration: new Map(),
    currency: new Map(),
    tag: new Map(),
    link: new Map(),
  };
  const count = (names: Map<string, number>, name: string) => {
    if (name) names.set(name, (names.get(name) ?? 0) + 1);
  };
  text.split(/\r\n|\n|\r/).forEach((line, index) => {
    if (index + 1 === skipLine || !/^(?:\s+\S|\d{4}-)/.test(line)) return;
    const strings = [...line.matchAll(STRING)].map((match) =>
      match[1]!.replace(/\\(.)/g, "$1"),
    );
    const code = line.replace(STRING, '""').replace(/;.*$/, "");
    if (TRANSACTION.test(line)) {
      if (strings.length > 1) count(vocabulary.payee, strings[0]!);
      count(vocabulary.narration, strings[strings.length > 1 ? 1 : 0] ?? "");
      for (const match of code.matchAll(/(?<=\s)([#^])([\w\-/.]+)/g)) {
        count(match[1] === "#" ? vocabulary.tag : vocabulary.link, match[2]!);
      }
      return;
    }
    for (const [name] of code.matchAll(ACCOUNT_NAME)) {
      count(vocabulary.account, name);
    }
    for (const match of code.matchAll(AMOUNT_CURRENCY)) {
      count(vocabulary.currency, match[1]!);
    }
  });
  return vocabulary;
}

/** `known` and the file's own names together, the file's most used first. */
export function rankNames(
  known: readonly string[],
  used: ReadonlyMap<string, number>,
): string[] {
  return [...new Set([...used.keys(), ...known])].sort(
    (a, b) =>
      (used.get(b) ?? 0) - (used.get(a) ?? 0) || (a < b ? -1 : a > b ? 1 : 0),
  );
}

/** A character inside a word: a vowel sign, accent or joiner starts no part. */
const IN_WORD = /[\p{L}\p{M}\p{N}\p{Join_Control}]/u;

/**
 * The names `typed` could mean, best first and otherwise in the order given:
 * a part that starts with it (`foo` in `Expenses:Food`), then it anywhere,
 * then its letters in order.
 */
export function matchNames(names: readonly string[], typed: string): string[] {
  const query = typed.toLowerCase();
  if (!query) return [...names];
  const rank = (name: string): number => {
    const text = name.toLowerCase();
    for (let at = text.indexOf(query); at >= 0; ) {
      if (at === 0 || !IN_WORD.test(text[at - 1]!)) return 0;
      at = text.indexOf(query, at + 1);
    }
    if (text.includes(query)) return 1;
    let found = 0;
    for (const char of text) if (char === query[found]) found += 1;
    return found === query.length ? 2 : 3;
  };
  return names
    .map((name, index) => ({ name, index, rank: rank(name) }))
    .filter((match) => match.rank < 3)
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((match) => match.name);
}

/** A name as it is written inside a Beancount string. */
export function escapeBeancountString(value: string): string {
  return value.replace(/[\\"]/g, "\\$&");
}

/**
 * A new transaction as a Monaco snippet: Tab goes payee, narration, account,
 * amount, balancing account. Its stops are empty, so one left unfilled never
 * leaves sample text in the ledger.
 */
export function transactionSnippet(date: string, currency?: string): string {
  const amount = currency ? `$4 ${currency}` : "$4";
  return `${date} * "$1" "$2"\n  $3  ${amount}\n  $5\n$0`;
}
