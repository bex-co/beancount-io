import type { ApolloClient } from "@apollo/client";
import {
  GetLedgerFileDocument,
  type GetLedgerFileQuery,
} from "@/graphql/definitions";
import { mayHaveBeenWritten } from "@/common/lib/errors/error-message";
import { base64Encode, hasUtf8Bom } from "@/common/lib/utils/encode";

export type FileRevision = NonNullable<GetLedgerFileQuery["getLedgerFile"]>;

export type FileWriteCheck = {
  /** What was sent. */
  content: string;
  /** The `sha` it was sent against. */
  base?: string;
  error: unknown;
};

/** The write may be in the file, or land yet. */
export class FileWriteUnconfirmedError extends Error {
  constructor() {
    super("Could not verify the file after the write");
  }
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

/** Whether the file holds the base64 bytes that were sent. */
export function matchesFileWrite(
  revision: FileRevision | null | undefined,
  content: string,
): revision is FileRevision {
  // The API answers null for the content of an empty file.
  const held = revision?.content ?? (revision?.size === 0 ? "" : undefined);
  return held === content;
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

/**
 * Whether a write that is not in the file may still land there: nothing
 * refused it, and no other write changed the file since. After one, this one is
 * refused when it arrives.
 */
export function mayStillLand(
  { base, error }: FileWriteCheck,
  latest: FileRevision | null | undefined,
): boolean {
  return (!latest || latest.sha === base) && mayHaveBeenWritten(error);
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
  if (mayStillLand(attempt, revision)) throw new FileWriteUnconfirmedError();
  throw attempt.error;
}
