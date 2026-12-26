import type { ApolloClient } from "@apollo/client";
import {
  UpdateLedgerFileDocument,
  type GetLedgerFileQuery,
} from "@/graphql/definitions";
import { mayHaveBeenWritten } from "@/common/lib/errors/error-message";
import { isSaveConflict } from "../file-editor/components/ledger-file-view/save-conflict";
import {
  FileWriteUnconfirmedError,
  matchesFileWrite,
  readFileForVerification,
} from "../shared/lib/file-write";

/** The name belongs to a file this page did not make. */
export class FileNameTakenError extends Error {
  constructor() {
    super("Another file has this name");
  }
}

/** How far the reader's clock may be from the server's. */
const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * After a create that failed: settles whether it, or an earlier create of this
 * page, made the file all the same (w23-routine/554). `earlier` holds the texts
 * sent for this path whose outcome is still open. One of them can land after
 * its own look, and the next create is then refused because the name exists.
 *
 * The text decides whose file it is. A file that held the same text before, an
 * empty one above all, looks the same and is taken for the new one: it is what
 * the reader asked for, and nothing in it is changed.
 *
 * A first create can be refused for its own sake, too: when a kept connection
 * drops, Chrome sends the request again by itself and hands over only the
 * second answer. No answer is known to be lost then, so the file also has to
 * have been committed since `sentAt`.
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
  const open = mayHaveBeenWritten(error);
  const answerLost = open || earlier.length > 0;
  const nameRefused = isSaveConflict(error);
  if (!answerLost && !nameRefused) throw error;

  let file: GetLedgerFileQuery["getLedgerFile"];
  try {
    file = await readFileForVerification(client, ledgerId, path);
  } catch {
    throw open || (answerLost && nameRefused)
      ? new FileWriteUnconfirmedError()
      : error;
  }
  if (file?.path !== path) {
    // Not there yet: the create can still land after this look.
    throw open ? new FileWriteUnconfirmedError() : error;
  }
  if (matchesFileWrite(file, content)) {
    const committedAt = Date.parse(file.lastCommitterDate ?? "");
    if (answerLost || committedAt >= sentAt - CLOCK_SLACK_MS) return;
  }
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
