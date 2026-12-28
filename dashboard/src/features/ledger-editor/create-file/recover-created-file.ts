import type { ApolloClient } from "@apollo/client";
import { UpdateLedgerFileDocument } from "@/graphql/definitions";
import { mayHaveBeenWritten } from "@/common/lib/errors/error-message";
import { isSaveConflict } from "../file-editor/components/ledger-file-view/save-conflict";
import {
  FileWriteUnconfirmedError,
  matchesFileWrite,
} from "../shared/lib/file-write";
import {
  FileNameTakenError,
  findCreatedFile,
} from "../shared/lib/find-created-file";

/**
 * After a create that failed: settles whether it, or an earlier create of this
 * page, made the file all the same (`findCreatedFile`). `earlier` holds the
 * texts sent for this path whose outcome is still open. A file that holds one
 * of them gets the text as it is now.
 *
 * Returns when the file is there with `content`. Otherwise it throws
 * `FileNameTakenError`, `FileWriteUnconfirmedError` while the outcome is open,
 * or the refusal itself.
 */
export async function recoverCreatedFile({
  client,
  ledgerId,
  path,
  content,
  sentAt,
  earlier,
  error,
  message,
}: {
  client: ApolloClient;
  ledgerId: string;
  path: string;
  /** The base64 text this create sent. */
  content: string;
  /** When it was sent, on `Date.now()`'s clock. */
  sentAt: number;
  earlier: readonly string[];
  error: unknown;
  /** The commit message for a text changed since an earlier create. */
  message: string;
}): Promise<void> {
  const { file, made } = await findCreatedFile({
    client,
    ledgerId,
    path,
    content,
    sentAt,
    earlierOpen: earlier.length > 0,
    error,
  });
  if (made) return;
  if (!earlier.some((text) => matchesFileWrite(file, text))) {
    throw new FileNameTakenError();
  }

  // An earlier create made it, and the text was changed since. The next try
  // settles an update that lost its answer, or was sent twice.
  await client
    .mutate({
      mutation: UpdateLedgerFileDocument,
      variables: { ledgerId, path, sha: file.sha, content, message },
    })
    .catch((failed: unknown) => {
      throw mayHaveBeenWritten(failed) || isSaveConflict(failed)
        ? new FileWriteUnconfirmedError()
        : failed;
    });
}
