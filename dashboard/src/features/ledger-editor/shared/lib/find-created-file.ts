import type { ApolloClient } from "@apollo/client";
import { mayHaveBeenWritten } from "@/common/lib/errors/error-message";
import { isSaveConflict } from "../../file-editor/components/ledger-file-view/save-conflict";
import {
  FileWriteUnconfirmedError,
  matchesFileWrite,
  readFileForVerification,
  type FileRevision,
} from "./file-write";

/** The name belongs to a file this page did not make. */
export class FileNameTakenError extends Error {
  constructor() {
    super("Another file has this name");
  }
}

/** How far the reader's clock may be from the server's. */
const CLOCK_SLACK_MS = 5 * 60_000;

/**
 * After a create that failed: reads the file under its name, and says whether
 * this page `made` it all the same (w23-routine/554). It only reads.
 *
 * The bytes decide whose file it is. A file that held the same ones before, an
 * empty one above all, looks the same and is taken for the new one: it is what
 * the reader asked for, and nothing in it is changed.
 *
 * A first create can be refused for its own sake, too: when a kept connection
 * drops, Chrome sends the request again by itself and hands over only the
 * second answer. No answer is known to be lost then, so the file also has to
 * have been committed since `sentAt`.
 *
 * Throws `FileWriteUnconfirmedError` while the outcome is open, or the refusal
 * itself when there is no such file.
 */
export async function findCreatedFile({
  client,
  ledgerId,
  path,
  content,
  sentAt,
  earlierOpen,
  error,
}: {
  client: ApolloClient;
  ledgerId: string;
  path: string;
  /** The base64 bytes this create sent. */
  content: string;
  /** When it was sent, on `Date.now()`'s clock. */
  sentAt: number;
  /**
   * Whether an earlier create of this page for this path is still open. It can
   * land after its own look, and this one is then refused because the name
   * exists.
   */
  earlierOpen: boolean;
  error: unknown;
}): Promise<{ file: FileRevision; made: boolean }> {
  const open = mayHaveBeenWritten(error);
  const answerLost = open || earlierOpen;
  const nameRefused = isSaveConflict(error);
  if (!answerLost && !nameRefused) throw error;

  let file: FileRevision | null;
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
  const committedAt = Date.parse(file.lastCommitterDate ?? "");
  return {
    file,
    made:
      matchesFileWrite(file, content) &&
      (answerLost || committedAt >= sentAt - CLOCK_SLACK_MS),
  };
}
