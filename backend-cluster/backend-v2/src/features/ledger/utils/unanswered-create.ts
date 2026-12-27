import type { Api as GiteaApi } from "@/features/gitea/client/gitea-api";
import type { FavaLedgerPublic } from "@/features/ledger/types/fava-api.types";
import { requestInProgressConflict } from "@/features/ledger/utils/entry-write-idempotency";
import {
  findCommitOf,
  gitBlobSha,
} from "@/features/ledger/utils/unanswered-commit";
import { FAVA_WRITE_TIMEOUT_MS } from "@/foundation/fava";
import type { ConflictError } from "@/shared/errors";
import { parseLedgerId } from "@/shared/str";

/**
 * How long the ledger service may work on a creation: as long again as this
 * server waits for it. After that it has died, or never ran.
 */
const CREATE_AT_WORK_MS = 2 * FAVA_WRITE_TIMEOUT_MS;
/** How far the Git host's clock, which dates a ledger, may be behind ours. */
const CLOCK_SKEW_MS = 10_000;

/** A creation that was sent and never answered (w23-routine/567). */
export interface UnansweredCreate {
  sentAt: number;
  /** Its files, each as the blob its text makes: they can depend on the day. */
  files: { path: string; sha: string }[];
}

/** What a creation of `files`, sent now, leaves to recognize it by. */
export function creationEvidence(
  files: Record<string, string>,
): UnansweredCreate {
  return {
    sentAt: Date.now(),
    files: Object.entries(files).map(([path, text]) => ({
      path,
      sha: gitBlobSha(text),
    })),
  };
}

/** The refusal of a repeat that cannot have its ledger yet. */
export function creationInProgress(): ConflictError {
  return requestInProgressConflict(
    "Ledger creation",
    "A creation with this requestId is still in progress",
    "Wait a few seconds and repeat the same call with the same requestId: once the first attempt finishes it returns that ledger, or that attempt's refusal. Send a new requestId only to start a separate creation.",
  );
}

/**
 * Whether one of `attempts` made `ledger`, which has the name they asked for:
 * it dates from while that attempt was at work, and its first commit holds
 * that attempt's files, whatever was written since.
 *
 * The service creates the repository first and commits the files last, and
 * deletes it when it cannot. One without a commit is therefore still being
 * made, until the attempt is past {@link CREATE_AT_WORK_MS}.
 */
export async function isCreatedBy(
  attempts: readonly UnansweredCreate[],
  ledger: FavaLedgerPublic,
  client: Pick<GiteaApi<unknown>, "repos">,
): Promise<boolean> {
  const createdAt = Date.parse(ledger.created_at);
  const { ledgerOwner, ledgerName } = parseLedgerId(ledger.full_name);
  for (const { sentAt, files } of attempts) {
    const end = sentAt + CREATE_AT_WORK_MS;
    const during = createdAt >= sentAt - CLOCK_SKEW_MS && createdAt <= end;
    if (!during) continue;
    if (ledger.empty) {
      if (Date.now() < end) throw creationInProgress();
    } else if (
      await findCommitOf(client, ledgerOwner, ledgerName, undefined, files, 1)
    ) {
      return true;
    }
  }
  return false;
}
