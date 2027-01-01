import type { ReportedProjection } from "@/features/ledger/utils/bean-check-errors";
import {
  replayedPreviewMessage,
  runIdempotentEntryWrite,
  sendCommit,
  unconfirmedWhileOpen,
} from "@/features/ledger/utils/entry-write-idempotency";
import {
  inLedgerWriteTurn,
  ledgerWriteTurnTaken,
} from "@/features/ledger/utils/ledger-write-turn";
import { ledgerHeadCommit } from "@/features/ledger/utils/unanswered-commit";
import type { FavaApiClient } from "@/foundation/fava";
import { ConflictError } from "@/shared/errors";

/** What every delete and edit of entries answers. */
interface SliceWriteResult extends Replayable {
  message: string;
  dryRun: boolean;
  files: string[];
  preview?: { path: string; text: string }[];
  commit?: string;
  validation: ReportedProjection;
}

/** A preview of a write its `requestId` already made: `message` says so. */
export interface Replayable {
  replayed?: true;
}

/**
 * How one request goes to the ledger. On a `base`, the entries are the ones
 * their hashes named there. `ask` writes nothing: it finds the commit since
 * `base` that made this write, whose answer it returns, `commit` included.
 */
export interface SliceSend {
  base?: string;
  ask?: boolean;
}

/**
 * Run a delete or an edit of entries at most once per `requestId`
 * (w23-routine/549), on the terms of {@link runIdempotentEntryWrite}.
 *
 * An entry's hash counts the identical ones before it, so once a delete has
 * landed, the same hash names the twin that is left, and a plain repeat takes
 * that one too. Every attempt under one id therefore names its entries on the
 * commit the first one saw, `base`. A repeat asks for the commit since then
 * that made this change, whatever version it landed on; and one that still
 * comes after the landing, or before a delayed first attempt, meets one twin
 * fewer and is refused, never applied to the twin.
 *
 * So does a write that has to wait for its turn, with an id or without: the
 * one ahead of it may be the delete that hands its hash to the twin
 * (w31-routine/787).
 */
export async function runIdempotentSliceWrite<
  T extends SliceWriteResult,
>(params: {
  client: Pick<FavaApiClient, "repo">;
  ledgerOwner: string;
  ledgerName: string;
  userId: string;
  operation: "deleteEntry" | "deleteEntries" | "updateEntry";
  requestId: string | null | undefined;
  /** The write's input, as the service normalized it. */
  request: Record<string, unknown> & { allowInvalid?: boolean };
  dryRun: boolean | undefined;
  send: (how: SliceSend) => Promise<T>;
}): Promise<T> {
  const { client, ledgerOwner, ledgerName, operation, request } = params;
  const ledgerId = `${ledgerOwner}/${ledgerName}`;
  const send = (how: SliceSend) =>
    params.dryRun || how.ask
      ? params.send(how)
      : inLedgerWriteTurn(ledgerId, () => params.send(how));
  return runIdempotentEntryWrite<T, string>({
    userId: params.userId,
    ledgerId,
    operation,
    requestId: params.requestId,
    // `false` is what an omitted flag means.
    request: { ...request, allowInvalid: request.allowInvalid || undefined },
    committed: () => true,
    preview: params.dryRun
      ? {
          replay: (first) => ({
            ...first,
            dryRun: true,
            replayed: true,
            message: replayedPreviewMessage(
              first.commit,
              operation === "updateEntry" ? "change" : "delete",
            ),
            files: [],
            preview: [],
            commit: undefined,
          }),
        }
      : undefined,
    write: (run) =>
      unconfirmedWhileOpen(run, async () => {
        const earlier = run?.unanswered[0];
        const waits = !params.dryRun && ledgerWriteTurnTaken(ledgerId);
        const base =
          earlier ??
          (run || waits
            ? await ledgerHeadCommit(client, ledgerOwner, ledgerName)
            : undefined);
        if (!base) return send({});
        const write = async () => {
          if (earlier) {
            const found = await send({ base, ask: true });
            if (found.commit) return found;
          }
          return sendCommit(run, base, () => send({ base }));
        };
        try {
          return await write();
        } catch (error) {
          if (!earlier || !(error instanceof ConflictError)) throw error;
          // The earlier attempt may have landed since it was asked about.
          const found = await send({ base, ask: true });
          if (found.commit) return found;
          throw error;
        }
      }),
  });
}
