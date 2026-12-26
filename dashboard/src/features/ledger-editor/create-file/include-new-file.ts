import type { ApolloClient } from "@apollo/client";
import {
  GetLedgerFileDocument,
  GetLedgerSourceFilesDocument,
  UpdateLedgerFileDocument,
} from "@/graphql/definitions";
import { mayHaveBeenWritten } from "@/common/lib/errors/error-message";
import {
  base64Decode,
  base64Encode,
  hasUtf8Bom,
  isStrictUtf8,
} from "@/common/lib/utils/encode";
import { FileWriteUnconfirmedError } from "../shared/lib/file-write";

export const ENTRY_POINT = "main.bean";

/** An include loads a file whatever the letter case of its extension. */
export function canIncludeNewFile(path: string): boolean {
  return (
    /\.(bean|beancount)$/i.test(path) && path.toLowerCase() !== ENTRY_POINT
  );
}

const INCLUDE = /^[ \t]*include[ \t]+"([^"]*)"/;

/**
 * The entry point with an include for `path` below its last one, or null when
 * it has that include. Beancount ends a line at `\n` only: a lone `\r` is text
 * inside a line, as an import can leave in a narration (w23-routine/516).
 */
function withIncludeLine(content: string, path: string): string | null {
  // A bracket in a portable file name can start an include glob. Use a
  // character class containing only a literal opening bracket.
  const target = path.replaceAll("[", "[[]");
  const eol = content.match(/\r?\n/)?.[0] ?? "\n";
  let at = content.length;
  let nextLine = 0;
  for (const line of content.split("\n")) {
    nextLine += line.length + 1;
    const included = INCLUDE.exec(line)?.[1];
    if (included === target) return null;
    if (included !== undefined) at = nextLine;
  }
  const before = content.slice(0, at);
  const separator = before && !before.endsWith("\n") ? eol : "";
  return `${before}${separator}include "${target}"${eol}${content.slice(at)}`;
}

export async function isFileIncluded(
  client: ApolloClient,
  ledgerId: string,
  path: string,
): Promise<boolean | undefined> {
  const { data } = await client.query({
    query: GetLedgerSourceFilesDocument,
    variables: { ledgerId },
    fetchPolicy: "no-cache",
  });
  return data?.getLedgerSourceFiles.includes(path);
}

/**
 * Add a direct include only when the new file isn't already loaded. Throws
 * `FileWriteUnconfirmedError` when the line was sent and may be there.
 */
export async function includeNewFile({
  client,
  ledgerId,
  path,
  notLoaded,
  message,
}: {
  client: ApolloClient;
  ledgerId: string;
  path: string;
  notLoaded: readonly string[];
  message: string;
}): Promise<boolean> {
  if (!notLoaded.includes(path)) {
    // An absent write warning can mean the file matched an existing glob or
    // the server couldn't check which files are loaded. Read the closure.
    if (await isFileIncluded(client, ledgerId, path)) return false;
  }

  const { data } = await client.query({
    query: GetLedgerFileDocument,
    variables: { ledgerId, path: ENTRY_POINT },
    fetchPolicy: "no-cache",
  });
  const root = data?.getLedgerFile;
  if (
    !root?.sha ||
    root.type !== "file" ||
    root.encoding !== "base64" ||
    atob(root.content ?? "").length !== root.size ||
    !isStrictUtf8(root.content)
  ) {
    throw new Error("Couldn't read the entry point as UTF-8");
  }

  const content = withIncludeLine(base64Decode(root.content ?? ""), path);
  if (content === null) return false;

  const bom = hasUtf8Bom(root.content) ? "\uFEFF" : "";
  const result = await client
    .mutate({
      mutation: UpdateLedgerFileDocument,
      variables: {
        ledgerId,
        path: ENTRY_POINT,
        sha: root.sha,
        content: base64Encode(bom + content),
        message,
      },
    })
    .catch((error: unknown) => {
      throw mayHaveBeenWritten(error) ? new FileWriteUnconfirmedError() : error;
    });
  if (!result.data?.updateLedgerFile) {
    throw new Error("The entry point update returned no revision");
  }
  return true;
}
