import { ACCOUNT_CHAR, isValidLeaf, isValidRoot } from "./account-matcher";
import { splitByteOrderMark } from "./byte-order-mark";
import { holdsAccount } from "./document-folders";
import {
  formatOptionLine,
  resolveDocumentTarget,
  scanIncludeLines,
} from "./include-target";
import { isSkippedLine } from "./skipped-line";
import { withStrayQuotesMasked } from "./stray-quotes";

/**
 * Rename one account, and every account under it, in Beancount source text
 * (w1/m43). Lexer-aware: only account tokens outside strings and comments
 * change, and a token matches on whole account names, so renaming
 * `Assets:Check` leaves `Assets:Checking` alone and `Assets:Check:Old`
 * becomes `<to>:Old`.
 *
 * Strings may span lines and hold `\"`; a `;` starts a comment to the end of
 * the line; a line Beancount skips whole (one starting with `*`, `#`, `:`,
 * `!`, `&`, `?` or `%`, see `isSkippedLine`) is a comment too, and a `"` on it
 * opens no string (w31-routine/099); nor does a `"` Beancount's lexer reads inside an
 * invalid token (`"Dell 27" Monitor"`, see `withStrayQuotesMasked`, w31-routine/266).
 * Line 1 starts past a leading byte-order mark, as the engine reads it
 * (w31-routine/100). Line endings are kept byte for byte.
 */

/** What the rename does, as REST, GraphQL and MCP describe it; each adds its own preview and undo names. */
export const RENAME_ACCOUNT_DESCRIPTION =
  'Rename an account and every account under it across the ledger\'s loaded files in one commit: account tokens outside strings and comments, whole names only, and the value of each account_current_* or account_previous_* option whose equity leaf names one of them. Its folders under each option "documents" root move in the same commit, each document line naming a moved file is rewritten to its new path, and bank mappings move with it. Refused for an invalid name, another root, a name the ledger already uses, a name such an option cannot hold, or a documents folder of the new name that already holds files; new bean-check errors refuse the commit unless allowInvalid.';

/** The rename result's `documents`, as REST, GraphQL and MCP publish it (w31-routine/149). */
export const RENAMED_DOCUMENTS_DESCRIPTION =
  "Each file moved from a renamed account's folder under an option \"documents\" root to the same place under the new name's folder, so its statements stay documents of the account. A document line that names it is rewritten to its new path and listed in files.";

export interface AccountRenameChange {
  /** 1-based line of the source text. */
  line: number;
  before: string;
  after: string;
}

/**
 * Whether `char` continues an account token, as the loader reads one: a
 * zero-width joiner or non-joiner inside a Persian or Indic name does, so
 * renaming `Expenses:X` leaves `Expenses:X\u200cY` alone.
 */
function isNameChar(char: string | undefined): boolean {
  return char !== undefined && ACCOUNT_CHAR.test(char);
}

/** Whether the account name at `text[j]` goes on: a name character, or `:` before one. */
function continuesName(text: string, j: number): boolean {
  return isNameChar(text[j]) || (text[j] === ":" && isNameChar(text[j + 1]));
}

/**
 * Whether a name can start at `text[i]`: it follows no name character and no
 * `:`, unless that `:` closes a metadata key whose value starts right at `i`
 * (`  ref:Assets:Cash`, `pushmeta ref:Assets:Cash`, w31-routine/585).
 */
function startsName(text: string, i: number, afterMetaKey: boolean): boolean {
  return afterMetaKey || (!isNameChar(text[i - 1]) && text[i - 1] !== ":");
}

/**
 * Beancount metadata key prefixes whose `:` may immediately precede an account
 * token with no whitespace (`  ref:Assets:Cash`, `pushmeta ref:Assets:Cash`,
 * w31-routine/585). Both stock Beancount's Flex lexer (`[a-z][A-Za-z0-9_-]+/:`)
 * and `@rustledger/wasm` require at least two characters starting with ASCII
 * lowercase `[a-z]`.
 */
const INDENTED_META_KEY = /[ \t]+[a-z][A-Za-z0-9_-]+:/y;
const PUSHMETA_KEY = /pushmeta[ \t]+[a-z][A-Za-z0-9_-]+:/y;

/**
 * Characters that may immediately precede a standalone `pushmeta` keyword in
 * Beancount's lexer (start of line, whitespace, a closing `"`, or single-char
 * punctuation that never continues into an identifier, tag `#`, link `^`, or
 * account `:`).
 */
const BEFORE_PUSHMETA = /[ \t\r\n"/|@{},~+()*!&?%]/;

/**
 * End offset of a metadata key prefix (`  ref:` at line start, or
 * `pushmeta ref:`) starting at `i` in `read`, or `undefined` if none begins
 * there.
 */
function metadataKeyEnd(
  read: string,
  i: number,
  start: number,
): number | undefined {
  const char = read[i];
  if (
    (i === start || read[i - 1] === "\n") &&
    (char === " " || char === "\t")
  ) {
    INDENTED_META_KEY.lastIndex = i;
    if (INDENTED_META_KEY.test(read)) return INDENTED_META_KEY.lastIndex;
  }
  if (char === "p" && (i === start || BEFORE_PUSHMETA.test(read[i - 1]!))) {
    PUSHMETA_KEY.lastIndex = i;
    if (PUSHMETA_KEY.test(read)) return PUSHMETA_KEY.lastIndex;
  }
  return undefined;
}

/**
 * Calls `visit` with each position in `text` outside strings and comments,
 * stepping past metadata key prefixes so an account value immediately
 * following a metadata key's `:` is visited at its start with
 * `afterMetaKey = true`.
 * `visit` may return a later position to go on from, past a name it read.
 */
function forEachCodeOffset(
  text: string,
  visit: (offset: number, afterMetaKey: boolean) => number | void,
) {
  // Offsets stay positions in `text`, mark included, so a rewrite keeps it.
  const { bom, text: body } = splitByteOrderMark(text);
  const start = bom.length;
  // Strings as Beancount reads them: a stray quote opens none (w31-routine/266).
  const read = bom + withStrayQuotesMasked(body);
  let inString = false;
  let metaValueAt = -1;
  for (let i = start; i < read.length; i++) {
    const char = read[i];
    if (inString) {
      if (char === "\\") i++;
      else if (char === '"') inString = false;
    } else if (char === '"') {
      inString = true;
    } else if (
      char === ";" ||
      ((i === start || read[i - 1] === "\n") &&
        isSkippedLine(read.slice(i, i + 2)))
    ) {
      const end = read.indexOf("\n", i);
      if (end === -1) break;
      i = end;
    } else {
      const metaEnd = metadataKeyEnd(read, i, start);
      if (metaEnd !== undefined) {
        metaValueAt = metaEnd;
        i = metaEnd - 1;
        continue;
      }
      const next = visit(i, i === metaValueAt);
      // A name holds no quote, `;` or line break, so skipping it skips none.
      if (next !== undefined) i = next - 1;
    }
  }
}

/** Each position in `text` where an account token names `account` or one under it. */
export function accountTokenOffsets(text: string, account: string): number[] {
  const offsets: number[] = [];
  forEachCodeOffset(text, (i, afterMetaKey) => {
    if (!text.startsWith(account, i) || !startsName(text, i, afterMetaKey)) {
      return;
    }
    const j = i + account.length;
    // The name ends here, or goes on only under `account` (`account:Child`).
    if (text[j] === ":" ? isNameChar(text[j + 1]) : !isNameChar(text[j])) {
      offsets.push(i);
    }
  });
  return offsets;
}

/** The name of each token in `text` that holds a `:`, as an account does, in order. */
function accountTokenNames(text: string): string[] {
  const names: string[] = [];
  forEachCodeOffset(text, (i, afterMetaKey) => {
    if (!isNameChar(text[i]) || !startsName(text, i, afterMetaKey)) return;
    const name = nameAt(text, i, 0);
    if (name.includes(":")) names.push(name);
    return i + name.length;
  });
  return names;
}

/** Every distinct account name `texts` spell outside strings and comments. */
export function accountNamesIn(texts: readonly string[]): Set<string> {
  return new Set(texts.flatMap(accountTokenNames));
}

/** The full name of the account token starting at `offset`. */
function nameAt(text: string, offset: number, prefixLength: number): string {
  let end = offset + prefixLength;
  while (continuesName(text, end)) end++;
  return text.slice(offset, end);
}

/** The names at or under `account` that account tokens in `text` spell, at `offsets`. */
export function accountNamesAt(
  text: string,
  offsets: readonly number[],
  account: string,
): string[] {
  return offsets.map((offset) => nameAt(text, offset, account.length));
}

/** The distinct account names at or under `account` across `texts`. */
export function accountNamesUnder(
  texts: readonly string[],
  account: string,
): Set<string> {
  return new Set(
    texts.flatMap((text) =>
      accountNamesAt(text, accountTokenOffsets(text, account), account),
    ),
  );
}

/** `name` with `from` replaced by `to` when it is `from` or under it; otherwise undefined. */
export function renameAccountName(
  name: string,
  from: string,
  to: string,
): string | undefined {
  return name === from || name.startsWith(`${from}:`)
    ? to + name.slice(from.length)
    : undefined;
}

/**
 * `text` with the account tokens at `offsets` (each naming `from` or one under
 * it) renamed to `to`, and the lines that changed.
 */
export function renameAccountAt(
  text: string,
  offsets: readonly number[],
  from: string,
  to: string,
): { text: string; changes: AccountRenameChange[] } {
  if (offsets.length === 0) return { text, changes: [] };
  let renamed = "";
  let last = 0;
  for (const offset of offsets) {
    renamed += text.slice(last, offset) + to;
    last = offset + from.length;
  }
  renamed += text.slice(last);
  return { text: renamed, changes: changedLines(text, renamed) };
}

/**
 * Each line `after` rewrites in `before`, as the engine reads it: no
 * byte-order mark on line 1. A rename keeps every line where it was.
 */
export function changedLines(
  before: string,
  after: string,
): AccountRenameChange[] {
  const old = splitByteOrderMark(before).text.split("\n");
  const now = splitByteOrderMark(after).text.split("\n");
  return old.flatMap((line, index) =>
    line === now[index]
      ? []
      : [
          {
            line: index + 1,
            before: line.replace(/\r$/u, ""),
            after: now[index].replace(/\r$/u, ""),
          },
        ],
  );
}

/**
 * `message` with each whole account name at or under `from` renamed to `to`,
 * so an error the ledger already had reads as it will once the rename lands
 * (w31-routine/114). Engine prose, not source: there are no strings or comments to
 * skip, and a name ends at the first character that cannot continue it, so
 * the `:` in `Balance failed for Assets:Cash: expected …` closes the name and
 * `Assets:Cash:Petty` is a child. When `skipTo` is set (matching the `after`
 * side of a parent-to-child rename such as `Assets:Bank` -> `Assets:Bank:Sub`),
 * occurrences already at or under `to` are left alone rather than renamed a
 * second time (w31-routine/620).
 */
export function renameAccountInMessage(
  message: string,
  from: string,
  to: string,
  skipTo = false,
): string {
  const guardTo = skipTo && to.startsWith(`${from}:`);
  let renamed = "";
  let last = 0;
  for (
    let i = message.indexOf(from);
    i !== -1;
    i = message.indexOf(from, i + 1)
  ) {
    const end = i + from.length;
    if (
      isNameChar(message[i - 1]) ||
      message[i - 1] === ":" ||
      isNameChar(message[end])
    ) {
      continue;
    }
    if (
      guardTo &&
      message.startsWith(to, i) &&
      !isNameChar(message[i + to.length])
    ) {
      continue;
    }
    renamed += message.slice(last, i) + to;
    last = end;
  }
  return renamed + message.slice(last);
}

/** `renameAccountAt` over every account token in `text` naming `from` or one under it. */
export function renameAccountInText(
  text: string,
  from: string,
  to: string,
): { text: string; changes: AccountRenameChange[] } {
  return renameAccountAt(text, accountTokenOffsets(text, from), from, to);
}

/**
 * The options that name an equity account by its leaf, joined to the
 * `name_equity` root (`options.get_current_accounts` and
 * `get_previous_accounts`): where every balance sheet books the period's net
 * income and conversions, and where a time filter books earlier earnings and
 * opening balances.
 */
const EQUITY_LEAF_OPTIONS = new Set([
  "account_current_earnings",
  "account_current_conversions",
  "account_previous_earnings",
  "account_previous_balances",
  "account_previous_conversions",
]);

/**
 * The equity root `source` (the entry point's text) declares: its last
 * `option "name_equity"` with a valid root, or Beancount's `Equity`. Stock
 * Beancount reads this option from the entry point alone, and so does the
 * ledger service (`deriveReportAccounts`).
 */
export function equityRoot(source: string | undefined): string {
  let equity = "Equity";
  for (const { option } of scanIncludeLines(source ?? "")) {
    if (option?.name === "name_equity" && isValidRoot(option.value)) {
      equity = option.value;
    }
  }
  return equity;
}

/**
 * `text` with each `account_current_*` or `account_previous_*` option whose
 * account (`<equity>:<value>`) is `from` or one under it rewritten to name
 * its new name, so the reports book where they did (w31-routine/214). The option
 * keeps its quotes, spacing and comment. A value that is no valid leaf names
 * nothing, since Beancount keeps the default for it, and is left as written.
 */
export function renameAccountOptions(
  text: string,
  equity: string,
  from: string,
  to: string,
): string {
  if (!from.startsWith(`${equity}:`) || !text.includes("option")) return text;
  return scanIncludeLines(text)
    .map(({ line, option }) => {
      if (
        !option ||
        !EQUITY_LEAF_OPTIONS.has(option.name) ||
        !isValidLeaf(option.value)
      ) {
        return line;
      }
      const renamed = renameAccountName(`${equity}:${option.value}`, from, to);
      return renamed === undefined
        ? line
        : formatOptionLine(option, renamed.slice(equity.length + 1));
    })
    .join("\n");
}

/** The account names (with `from`'s descendants) a rename maps, in first-seen order. */
export function renamedAccounts(
  texts: readonly string[],
  from: string,
  to: string,
): { from: string; to: string }[] {
  return [...accountNamesUnder(texts, from)].map((name) => ({
    from: name,
    to: renameAccountName(name, from, to)!,
  }));
}

/**
 * The renames that could have made the first account token a commit changed,
 * the narrowest (longest) `from` first: `<from>:<rest>` at the parent became
 * `<to>:<rest>` at the commit, for `rest` empty or any run of trailing
 * components the two names share, each side keeping a root and a component.
 * Narrowest first yields the tightest prefix pair that explains every change,
 * avoiding over-broad matches on unrelated sibling accounts when validating
 * a revert (w31-routine/620). A rename keeps every token where it was, so a
 * file whose token count changed is no rename, and the first file whose
 * tokens differ names the pair if any does.
 */
function renameCandidates(
  files: readonly { before: string; after: string }[],
): [string, string][] {
  for (const { before, after } of files) {
    const was = accountTokenNames(before);
    const now = accountTokenNames(after);
    if (was.length !== now.length) return [];
    const at = was.findIndex((name, index) => name !== now[index]);
    if (at === -1) continue;
    const old = was[at]!.split(":");
    const renamed = now[at]!.split(":");
    const pairs: [string, string][] = [];
    for (
      let rest = 0;
      rest < Math.min(old.length, renamed.length) - 1 &&
      (rest === 0 || old.at(-rest) === renamed.at(-rest));
      rest += 1
    ) {
      pairs.push([
        old.slice(0, old.length - rest).join(":"),
        renamed.slice(0, renamed.length - rest).join(":"),
      ]);
    }
    return pairs;
  }
  return [];
}

/**
 * The single account rename a commit performed, if every modified file is
 * explained by one rename pair `[from, to]` (parent -> commit). Returns both
 * the reverted prefix pair `{ from: to, to: from }` (commit -> parent, for
 * validation when undoing the commit) and the exact per-account map (for
 * moving bank mappings back).
 */
function matchCommitAccountRename(
  files: readonly { path: string; before: string; after: string }[],
):
  | {
      reverted: { from: string; to: string };
      accounts: Map<string, string>;
    }
  | undefined {
  for (const [from, to] of renameCandidates(files)) {
    const root = from.slice(0, from.indexOf(":"));
    const offsets = files.map((file) => accountTokenOffsets(file.before, from));
    const exact =
      offsets.some((found) => found.length > 0) &&
      files.every((file, index) => {
        const renamed = renameAccountAt(
          file.before,
          offsets[index],
          from,
          to,
        ).text;
        return [renamed, renameAccountOptions(renamed, root, from, to)].some(
          (text) =>
            text === file.after
              ? file.after !== file.before
              : documentsRefiled(file.path, text, file.after, from, to),
        );
      });
    if (!exact) continue;
    const names = new Set(
      files.flatMap((file, index) =>
        accountNamesAt(file.before, offsets[index], from),
      ),
    );
    const used = accountNamesUnder(
      files.map((file) => file.before),
      to,
    );
    const accounts = new Map(
      [...names].map((name) => [renameAccountName(name, from, to)!, name]),
    );
    const merged = [...accounts.keys()].some(
      (name) => used.has(name) && !names.has(name),
    );
    if (!merged) return { reverted: { from: to, to: from }, accounts };
  }
  return undefined;
}

/**
 * The accounts a commit renamed, each by its name at the commit to its name
 * at the parent: the names reverting the commit gives them back (w31-routine/150).
 * Read from the commit's content alone, whatever its message says, so a
 * revert given its own message, and a revert of that, count (w31-routine/458).
 * Empty unless every file the commit modified (`before` at the parent,
 * `after` at the commit, at `path`) is exactly one rename of its parent, the
 * pair taken from the first account token the commit changed, and no new
 * name is one the parent already used, which renameAccount refuses as a
 * merge.
 *
 * A rename also rewrites each `document` filename that names a file it moves
 * out of the account's documents folder (w31-routine/181), and each option that names
 * the account by its equity leaf (w31-routine/214), so a file may differ from its
 * renamed parent in those, and a file may change in them alone, provided some
 * file names the account. The option is read under the account's own root,
 * the only equity root under which a rename rewrites it; a rename from before
 * w31-routine/214 left it as it was, and counts as well.
 */
export function accountsRenamedByCommit(
  files: readonly { path: string; before: string; after: string }[],
): Map<string, string> {
  return matchCommitAccountRename(files)?.accounts ?? new Map();
}

/**
 * The single account-prefix rename `{ from, to }` that reverting a commit
 * performs (its name at the commit back to its name at the parent), or
 * `undefined` when the commit is not a single account rename (w31-routine/620).
 */
export function revertedAccountRename(
  files: readonly { path: string; before: string; after: string }[],
): { from: string; to: string } | undefined {
  return matchCommitAccountRename(files)?.reverted;
}

/**
 * Whether `after` is `text` with only `document` filenames changed, each to
 * name the same file once `from`'s documents folder is `to`'s: the filename
 * resolves, from `path`'s folder, to `<root>/<a folder of from>/<rest>`
 * before and to `<root>/<a folder of to>/<rest>` after, for some root, where
 * a folder of an account is one discovery reads as its, a name stored
 * decomposed included (w31-routine/429).
 */
function documentsRefiled(
  path: string,
  text: string,
  after: string,
  from: string,
  to: string,
): boolean {
  const lines = scanIncludeLines(text);
  const rewritten = scanIncludeLines(after);
  if (lines.length !== rewritten.length) return false;
  return lines.every(({ line, document }, index) => {
    const now = rewritten[index]!;
    if (line === now.line) return true;
    if (
      !document ||
      !now.document ||
      document.prefix !== now.document.prefix ||
      document.suffix !== now.document.suffix
    ) {
      return false;
    }
    return refiled(
      resolveDocumentTarget(path, document.target).split("/"),
      resolveDocumentTarget(path, now.document.target).split("/"),
      from,
      to,
    );
  });
}

/**
 * Whether the path `is` is `was` with one run of folders that holds `from`'s
 * documents replaced by one that holds `to`'s, each path given as its names.
 */
function refiled(
  was: readonly string[],
  is: readonly string[],
  from: string,
  to: string,
): boolean {
  for (let start = 0; start < was.length && start < is.length; start += 1) {
    if (start > 0 && was[start - 1] !== is[start - 1]) return false;
    for (let end = start + 1; end < was.length; end += 1) {
      const rest = was.length - end;
      if (
        is.length - rest > start &&
        holdsAccount(was.slice(start, end), from) &&
        holdsAccount(is.slice(start, is.length - rest), to) &&
        was.slice(end).every((name, at) => name === is[is.length - rest + at])
      ) {
        return true;
      }
    }
  }
  return false;
}
