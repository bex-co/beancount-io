import type { ApolloClient } from "@apollo/client";
import {
  decodeLedgerFileContent,
  encodeLedgerFileContent,
  isLosslessLedgerFileContent,
  isUnreadableLargeFile,
  lineEndingOf,
} from "../../common/ledger-file-content";
import { isBeancountFile } from "../../common/ledger-file-types";
import {
  GetLedgerFileDocument,
  LedgerSourceFilesDocument,
  UpdateLedgerFileDocument,
} from "../../generated-graphql/graphql";

/** The entry point every ledger is read from. */
const ENTRY_POINT = "main.bean";

/**
 * Whether a new file at `path` can be offered an `include` in the entry point:
 * a Beancount file other than the entry point itself, with a name that fits in
 * a quoted include (a `"` or backslash would need escaping, so the offer is
 * left out rather than guessed).
 */
export function canIncludeNewFile(path: string): boolean {
  return (
    isBeancountFile(path) &&
    path.toLowerCase() !== ENTRY_POINT &&
    !/["\\]/.test(path)
  );
}

const INCLUDE_LINE = /^[ \t]*include[ \t]+"([^"\n]*)"[^\n]*(\r?\n|$)/gm;

/**
 * The entry point's text with an `include "<path>"` line for a new file, or
 * null when it already includes that exact path. The line goes after the last
 * existing include, else at the end, in the file's own line ending, so the
 * edit is one added line and not a rewrite of the file (w21/588).
 *
 * Beancount reads an include as a glob, where `notes [2026].bean` matches
 * `notes 2.bean` and not itself, so a `[` is written as the class holding only
 * it. The other glob characters, `*` and `?`, are refused in a file name.
 */
export function withIncludeLine(content: string, path: string): string | null {
  const target = path.replace(/\[/g, "[[]");
  const ending = lineEndingOf(content);
  const line = `include "${target}"`;
  let last: { end: number; terminated: boolean } | null = null;
  for (const match of content.matchAll(INCLUDE_LINE)) {
    if (match[1] === target) return null;
    last = { end: match.index + match[0].length, terminated: match[2] !== "" };
  }
  if (last) {
    return last.terminated
      ? content.slice(0, last.end) + line + ending + content.slice(last.end)
      : `${content}${ending}${line}${ending}`;
  }
  const lead = content === "" || content.endsWith("\n") ? "" : ending;
  return `${content}${lead}${line}${ending}`;
}

/**
 * Whether the ledger loads the file at `path`, through any include in any of
 * its files, patterns too, as the server resolves them. False when the read
 * fails: the caller then goes by the text of the entry point alone.
 */
export async function isFileLoaded(
  client: ApolloClient<object>,
  ledgerId: string,
  path: string,
): Promise<boolean> {
  try {
    const { data } = await client.query({
      query: LedgerSourceFilesDocument,
      variables: { ledgerId },
      fetchPolicy: "no-cache",
    });
    return data.getLedgerSourceFiles.includes(path);
  } catch {
    return false;
  }
}

/**
 * Makes the ledger load a file just created at `path`, adding an include to
 * the entry point unless one covers it already: `include "2026/*.bean"` loads
 * a new `2026/dec.bean`, and a second include of it is the error "Duplicate
 * filename parsed" (w23-routine/481). True once the file is loaded, false when
 * the include could not be written; never throws. A write that only lost its
 * answer counts as written: the ledger is asked again after any failure.
 */
export async function includeInEntryPoint(
  client: ApolloClient<object>,
  ledgerId: string,
  path: string,
): Promise<boolean> {
  try {
    if (await isFileLoaded(client, ledgerId, path)) return true;
    const { data } = await client.query({
      query: GetLedgerFileDocument,
      variables: { ledgerId, path: ENTRY_POINT },
      fetchPolicy: "network-only",
    });
    const file = data.getLedgerFile;
    // A file sent without its text would be replaced by the one new line.
    if (!file || isUnreadableLargeFile(file.content, file.size)) return false;
    const raw = file.content ?? "";
    // A file that is not valid UTF-8 would be rewritten with replacement
    // characters (w21/042): leave it alone.
    if (!isLosslessLedgerFileContent(raw, file.encoding)) return false;
    const next = withIncludeLine(
      decodeLedgerFileContent(raw, file.encoding),
      path,
    );
    if (next === null) return true;
    await client.mutate({
      mutation: UpdateLedgerFileDocument,
      variables: {
        ledgerId,
        path: ENTRY_POINT,
        content: encodeLedgerFileContent(next),
        sha: file.sha,
        message: `include ${path}`,
      },
    });
    return true;
  } catch {
    return isFileLoaded(client, ledgerId, path);
  }
}
