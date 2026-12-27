import {
  ApolloLink,
  makeVar,
  Observable,
  type GraphQLRequest,
} from "@apollo/client";
import { isMutationOperation } from "@apollo/client/utilities";
import { isEntryWriteInProgress } from "../entry-write";
import { isLedgerWriteUnconfirmed } from "../ledger-refusal";
import { fnv1a32 } from "../request-id";

/**
 * The writes whose answer was lost, so the app cannot say whether the ledger
 * has them. The app tells the user to check before trying again, and the list
 * they went back to was still the one from before the write: the saved entry
 * was missing, and got entered twice (w23-routine/550).
 */
type UnconfirmedWrite = {
  /** Which write: the same one sent again is the same write. */
  id: number;
  /** Or {@link NEW_LEDGER}. */
  ledgerId: string;
  /** When it has landed if it ever will, on `Date.now()`'s clock. */
  settledBy: number;
};

export const unconfirmedWritesVar = makeVar<readonly UnconfirmedWrite[]>([]);

/** How long the gateway waits for the ledger service, which may still write. */
export const MAY_LAND_FOR_MS = 90_000;

/**
 * Stands in for the ledger of a creation, which names none: what it changes is
 * the account's list of ledgers (w23-routine/566).
 */
export const NEW_LEDGER = "";

/** The creations, by name: `createLedgerFile` names its ledger. */
const CREATES_A_LEDGER = /^CreateLedger/;

/** Mutations that name a ledger and write nothing to it. */
const NOT_A_WRITE = /^(ParseReceipt|(Unstar|Star)Discovery)/;

/** Whether a request writes to a ledger. */
export const isLedgerWrite = ({
  query,
  operationName,
  variables,
}: GraphQLRequest): boolean =>
  isMutationOperation(query) &&
  typeof variables?.ledgerId === "string" &&
  !NOT_A_WRITE.test(operationName ?? "");

/** What a request writes to: a ledger, {@link NEW_LEDGER}, or null for neither. */
const writtenLedger = (request: GraphQLRequest): string | null => {
  if (isLedgerWrite(request)) return request.variables?.ledgerId;
  return CREATES_A_LEDGER.test(request.operationName ?? "") ? NEW_LEDGER : null;
};

/**
 * Notes every ledger write that ends unconfirmed, and forgets it when the same
 * write, sent again, succeeds. Every screen's writes pass here. The link that
 * ends a write without an answer (`write-limit.ts`) is below this one, so that
 * write is noted too.
 */
export const unconfirmedWriteLink = new ApolloLink((operation, forward) => {
  const ledgerId = writtenLedger(operation);
  if (ledgerId === null) return forward(operation);
  const { operationName, variables } = operation;
  const ended = (error: unknown) => {
    const unconfirmed =
      isLedgerWriteUnconfirmed(error) || isEntryWriteInProgress(error);
    const noted = unconfirmedWritesVar();
    // A refusal says nothing about an earlier try of the same write.
    if (!unconfirmed && (error !== null || noted.length === 0)) return;
    const id = fnv1a32([operationName, variables]);
    const others = noted.filter((write) => write.id !== id);
    const settledBy = Date.now() + MAY_LAND_FOR_MS;
    unconfirmedWritesVar(
      unconfirmed ? [...others, { id, ledgerId, settledBy }] : others,
    );
  };
  return new Observable((observer) =>
    forward(operation).subscribe({
      next: (result) => {
        ended(result.errors ? { graphQLErrors: result.errors } : null);
        observer.next(result);
      },
      error: (networkError) => {
        ended({ networkError });
        observer.error(networkError);
      },
      complete: () => observer.complete(),
    }),
  );
});

/** When the ledger's last unconfirmed write is settled, or null without one. */
export function ledgerSettledBy(
  writes: readonly UnconfirmedWrite[],
  ledgerId: string | null,
): number | null {
  const own = writes.filter((write) => write.ledgerId === ledgerId);
  return own.length > 0
    ? Math.max(...own.map(({ settledBy }) => settledBy))
    : null;
}

/**
 * Reads what is on screen now, and again after 5, 10, 20… seconds while an
 * unconfirmed write may still land: the user is looking at the list to see
 * whether it did. The first read sent from `settledBy` on is the last. If the
 * server answers any of it, the writes it covers are forgotten; if not
 * (offline), they stay for the next screen to start over.
 *
 * Each repeat of a failing query takes the stale-data notice away for a moment,
 * and the list jumps. So with one of them failing only the last read follows,
 * and with all of them (offline) none does. Returns how to stop.
 */
export function readUntilSettled({
  ledgerId,
  settledBy,
  read,
}: {
  ledgerId: string;
  settledBy: number;
  /** Resolves to whether each query on screen was answered. */
  read: () => Promise<boolean[]>;
}): () => void {
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const readThenWait = async (pause: number) => {
    const sentAt = Date.now();
    const answered = await read();
    if (!answered.includes(true)) return;
    if (sentAt >= settledBy) {
      unconfirmedWritesVar(
        unconfirmedWritesVar().filter(
          (write) => write.ledgerId !== ledgerId || write.settledBy > sentAt,
        ),
      );
    } else if (!stopped) {
      const left = settledBy - Date.now();
      timer = setTimeout(
        () => void readThenWait(pause * 2),
        answered.includes(false) ? left : Math.min(pause, left),
      );
    }
  };
  void readThenWait(5_000);
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
