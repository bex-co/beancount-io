import type { BeancountError, FileMap } from "@rustledger/wasm";
import { STOCK_ACCOUNT } from "./posting-syntax-errors";
import { loadedFiles, splitIntoBlocks } from "./source-slice";
import { withStockLines } from "./stock-lines";

/**
 * An account part that starts where the engine cannot start one.
 *
 * Beancount starts a part after the root with any decimal digit
 * (`account.ACC_COMP_NAME_RE` is `[\p{Lu}\p{Nd}]…`, its lexer takes any
 * non-ASCII character there, and the grammar only prefix-matches the root
 * and the first part, so later parts go unchecked), so a Persian account
 * number `Assets:Bank:Melli:۱۲۳۴`, an Arabic-Indic `Assets:Bank:١٢`, a
 * Devanagari `Assets:Bank:२०२६` or a full-width `Assets:Bank:１２` loads
 * clean in stock `bean-check`, `bea check` and Fava — and so does a later
 * part starting with any other character the engine cannot start one with,
 * such as `Assets:Qa:Bank:€x`. rustledger 0.24.0 starts a part only at a
 * letter it reads (`Lu`, `Lt`, `Lo`, as entry-tokens and the dashboard and
 * app have it) or `0-9`, and ends the account before anything else: `open`,
 * `close`, `note`, `pad`, `balance`, `document`, a `custom` value and a
 * metadata value act on the parent, and a posting is refused with amount
 * errors that never name the account (w31-routine/212 covered another script's
 * digit, which the engine reads as the start of a number; every other
 * unreadable start reads the same way). At the first part (`Assets:١٢`)
 * the line is a bare `parse error: unexpected input`.
 *
 * So the engine never reads such a directive: {@link withoutUnreadableAccounts}
 * blanks its lines, and {@link unreadableAccountErrors} reports one error per
 * line that writes such an account, naming it. Nothing is filed under the
 * parent, and no amount error stands in for the cause. Each part may continue
 * with any script's characters after the first (`Assets:Bank:X١` reads as
 * written), and a letter the engine reads or an ASCII digit starts a part as
 * before.
 *
 * Syntactic, like the stock-syntax scan: an account token is read as stock's
 * lexer reads one, outside strings and `;` comments, in a dated directive's
 * own lines, and only when its root starts with a letter the engine starts an
 * account with. `yarn verify:rustledger` fails once the raw engine reads such
 * a part as written, which is the cue to delete this file.
 */

/**
 * A part that starts where the engine cannot start one: any non-ASCII
 * character but a letter it reads (`Lu`, `Lt`, `Lo`). ASCII never matches:
 * `A-Z0-9` starts a part the engine reads, and nothing else starts a part
 * stock's lexer reads.
 */
export const UNREADABLE_PART = /:((?![\p{Lu}\p{Lt}\p{Lo}])\P{ASCII})/u;
/** A string or a comment, matched whole and skipped, or an account token. */
export const ACCOUNT_TOKEN_RE = withStockLines(
  new RegExp(
    String.raw`"(?:[^"\\]|\\.)*"|;[^\n]*|(?<![A-Za-z0-9'._/#^:-]|[^\x00-\x7f])(${STOCK_ACCOUNT})`,
    "gu",
  ),
);
/** A root the engine reads as one: an uppercase, titlecase or caseless letter. */
export const ENGINE_ROOT_START = /^[\p{Lu}\p{Lt}\p{Lo}]/u;

interface UnreadableAccount {
  /** 0-based line of the file. */
  line: number;
  /** 0-based column of the account on its line. */
  column: number;
  account: string;
  /** The character that starts the part the engine cannot read. */
  start: string;
}

/** A dated block's 0-based lines, its end exclusive, and what it writes. */
interface UnreadableBlock {
  startLine: number;
  endLine: number;
  accounts: UnreadableAccount[];
}

/**
 * Each dated block of `source` that writes an account the engine cannot read,
 * with the first such account on each of its lines.
 */
function unreadableBlocks(source: string): UnreadableBlock[] {
  // Most ledgers write no such part: one scan of the text says so.
  if (!UNREADABLE_PART.test(source)) return [];
  const found: UnreadableBlock[] = [];
  for (const block of splitIntoBlocks(source)) {
    if (!block.isDated || !UNREADABLE_PART.test(block.text)) continue;
    const accounts: UnreadableAccount[] = [];
    for (const match of block.text.matchAll(ACCOUNT_TOKEN_RE)) {
      const account = match[1];
      if (account === undefined || !ENGINE_ROOT_START.test(account)) continue;
      const start = UNREADABLE_PART.exec(account)?.[1];
      if (start === undefined) continue;
      const before = block.text.slice(0, match.index);
      const line = block.startLine + before.split("\n").length - 1;
      if (accounts.at(-1)?.line === line) continue;
      const column = match.index - (before.lastIndexOf("\n") + 1);
      accounts.push({ line, column, account, start });
    }
    if (accounts.length > 0) {
      found.push({
        startLine: block.startLine,
        endLine: block.endLine,
        accounts,
      });
    }
  }
  return found;
}

/**
 * `source` with each dated directive that writes an account the engine
 * cannot read blanked, its line breaks kept, so no line moves.
 */
export function withoutUnreadableAccounts(source: string): string {
  const blocks = unreadableBlocks(source);
  if (blocks.length === 0) return source;
  const lines = source.split("\n");
  for (const { startLine, endLine } of blocks) {
    lines.fill("", startLine, endLine);
  }
  return lines.join("\n");
}

/** One error per line of a loaded file that writes an account the engine cannot read. */
export function unreadableAccountErrors(
  files: FileMap,
  entryPoint: string,
): BeancountError[] {
  return loadedFiles(files, entryPoint).flatMap((file) =>
    unreadableBlocks(files[file]!).flatMap(({ accounts }) =>
      accounts.map(({ line, column, account, start }) => ({
        message: `Account "${account}": a part starting with "${start}" cannot be read here; start it with a letter or a digit 0–9`,
        code: "P0012",
        phase: "parse" as const,
        hint: null,
        file,
        line: line + 1,
        column: column + 1,
        end_line: null,
        end_column: null,
        severity: "error" as const,
      })),
    ),
  );
}
