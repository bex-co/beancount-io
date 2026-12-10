import { ACCOUNT_CHAR, isValidLeaf, isValidRoot } from "./account-matcher";
import { splitByteOrderMark } from "./byte-order-mark";
import { holdsAccount } from "./document-folders";
import {
  formatOptionLine,
  resolveIncludeTarget,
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

/** Each position in `text` where an account token names `account` or one under it. */
export function accountTokenOffsets(text: string, account: string): number[] {
  const offsets: number[] = [];
  // Offsets stay positions in `text`, mark included, so a rewrite keeps it.
  const { bom, text: body } = splitByteOrderMark(text);
  const start = bom.length;
  // Strings as Beancount reads them: a stray quote opens none (w31-routine/266).
  const read = bom + withStrayQuotesMasked(body);
  let inString = false;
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
    } else if (
      text.startsWith(account, i) &&
      !isNameChar(text[i - 1]) &&
      text[i - 1] !== ":"
    ) {
      const j = i + account.length;
      // The name ends here, or goes on only under `account` (`account:Child`).
      if (text[j] === ":" ? isNameChar(text[j + 1]) : !isNameChar(text[j])) {
        offsets.push(i);
      }
    }
  }
  return offsets;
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
 * `Assets:Cash:Petty` is a child.
 */
export function renameAccountInMessage(
  message: string,
  from: string,
  to: string,
): string {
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
 * The subject renameAccount gives its commit, `Rename <from> to <to>`, or
 * git's default for a revert of one (`Revert "…"`), any number of times over.
 */
const RENAME_SUBJECT = /^(?:Revert ")*Rename (\S+) to ([^\s"]+)"*$/u;

/**
 * The accounts a commit renamed, each by its name at the commit to its name
 * at the parent: the names reverting the commit gives them back (w31-routine/150).
 * Empty unless `subject` names a rename and every file the commit modified
 * (`before` at the parent, `after` at the commit, at `path`) is exactly that
 * rename of its parent, in either direction, so a revert of a revert counts
 * too. The subject alone is not enough: anyone who can push can write it.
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
  subject: string,
  files: readonly { path: string; before: string; after: string }[],
): Map<string, string> {
  const named = RENAME_SUBJECT.exec(subject);
  if (!named || files.length === 0) return new Map();
  const [, first, second] = named;
  for (const [from, to] of [
    [first, second],
    [second, first],
  ]) {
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
    return new Map(
      files
        .flatMap((file, index) =>
          accountNamesAt(file.before, offsets[index], from),
        )
        .map((name) => [renameAccountName(name, from, to)!, name]),
    );
  }
  return new Map();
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
      resolveIncludeTarget(path, document.target).split("/"),
      resolveIncludeTarget(path, now.document.target).split("/"),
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
