import type { ApolloClient } from "@apollo/client";
import {
  GetLedgerFileDocument,
  type GetLedgerFileQuery,
} from "@/graphql/definitions";
import { getErrorMessageKey } from "@/common/lib/errors/error-message";
import { base64Encode, hasUtf8Bom } from "@/common/lib/utils/encode";

type FileRevision = NonNullable<GetLedgerFileQuery["getLedgerFile"]>;

export type FileWriteCheck = { content: string; error: unknown };

export class FileWriteUnconfirmedError extends Error {
  constructor() {
    super("Could not verify the file after the write");
  }
}

export function isFileWriteWithoutReply(error: unknown): boolean {
  return (
    error instanceof TypeError &&
    getErrorMessageKey(error) === "common.errors.network"
  );
}

/** Preserve the byte-order mark that the text editor does not display. */
export function encodeFileEdit(
  content: string,
  original: string | null | undefined,
): string {
  return base64Encode(
    hasUtf8Bom(original) && !content.startsWith("\uFEFF")
      ? `\uFEFF${content}`
      : content,
  );
}

export function matchesFileWrite(
  revision: FileRevision | null | undefined,
  content: string,
): revision is FileRevision {
  return revision?.content === content;
}

export async function readFileForVerification(
  client: ApolloClient,
  ledgerId: string,
  path: string,
): Promise<FileRevision | null> {
  // Use the attempted path even if the user opened a different file.
  // A read already in flight could still be looking at the old revision.
  const { data } = await client.query({
    query: GetLedgerFileDocument,
    variables: { ledgerId, path },
    fetchPolicy: "no-cache",
    context: { queryDeduplication: false },
  });
  if (!data) throw new Error("No file revision in the verification response");
  return data.getLedgerFile;
}

/** Adopt the revision only when the latest read holds the bytes we sent. */
export async function verifyFileWrite(
  attempt: FileWriteCheck,
  read: (check: FileWriteCheck) => Promise<FileRevision | null | undefined>,
): Promise<FileRevision> {
  let revision: FileRevision | null | undefined;
  try {
    revision = await read(attempt);
  } catch {
    throw new FileWriteUnconfirmedError();
  }
  if (matchesFileWrite(revision, attempt.content)) return revision;
  throw attempt.error;
}
