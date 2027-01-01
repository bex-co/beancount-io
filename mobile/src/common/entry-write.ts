import { useCallback, useMemo, useRef } from "react";
import { useApolloClient } from "@apollo/client";
import { invalidateLedgerData } from "./apollo/invalidate-ledger";
import {
  failedBeforeSending,
  graphQLErrorExtensions,
} from "./graphql-error-codes";
import { fnv1a32, newRequestId } from "./request-id";

/**
 * Retry-safe entry writes (w3-routine/m61). Every entry save sends a `requestId`; the
 * server returns the first result to a repeat of the same id and request
 * instead of writing it twice.
 *
 * The id is this screen's nonce plus a fingerprint of what is being saved, so
 * a double tap or a retry of the same entry reuses it, while editing the entry
 * mints a new one. The nonce is renewed after a save, so two genuinely
 * identical entries saved one after the other stay two entries. A save that
 * throws keeps it, one still in progress after every retry above all: the
 * server may be about to write that one (w23-routine/553). The nonce ends with
 * the screen, so a form opened again starts a new one.
 *
 * Once a save got no answer, a changed entry goes out under that save's id too:
 * under one of its own, the ledger would hold both (w31-routine/785). The
 * server writes it when the first one never arrived, and refuses it when that
 * one was written, is being written, or was never answered by the ledger
 * service either. The screen then asks (`useEarlierSave`).
 */

/** Waits before retrying a write the server reports as still in progress. */
const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

/**
 * The write may have landed: the server was still writing it after every
 * retry. `ledgerWriteFailureMessage` says the save was not confirmed, and the
 * ledger's data is refreshed so the user can check before saving again.
 */
export class EntryWriteMaybeSavedError extends Error {
  constructor() {
    super("The entry write was still in progress after every retry");
    this.name = "EntryWriteMaybeSavedError";
  }
}

/**
 * Nothing was saved, since an earlier save of the entry may be in the ledger:
 * the server has its id with other content, or may have forgotten the id.
 */
export class EarlierSaveError extends Error {
  constructor() {
    super("An earlier save of the entry may be in the ledger");
    this.name = "EarlierSaveError";
  }
}

/**
 * How long the server is sure to know an id: 24 hours (`runIdempotentEntryWrite`
 * in `backend-cluster/backend-v2`), less an hour for a request that takes its
 * time. A phone can keep a form for longer.
 */
const ID_KNOWN_MS = 23 * 60 * 60 * 1000;

/** Whether `error` is the server's "this requestId is still writing" answer. */
export function isEntryWriteInProgress(error: unknown): boolean {
  return graphQLErrorExtensions(error).some(
    (extensions) =>
      extensions.code === "CONFLICT" && extensions.requestInProgress === true,
  );
}

/** Whether the server refused an id that it has with other content. */
function isRequestIdTaken(error: unknown): boolean {
  return graphQLErrorExtensions(error).some(
    ({ code, field }) => code === "VALIDATION_FAILED" && field === "requestId",
  );
}

/** What the server answers when the ledger service did not answer it. */
const NO_ANSWER_CODES: ReadonlySet<unknown> = new Set([
  "SERVICE_UNAVAILABLE",
  "INTERNAL_SERVER_ERROR",
]);

/** Whether the save that threw `error` may be in the ledger, or land yet. */
function mayHaveLanded(error: unknown): boolean {
  if (error instanceof EntryWriteMaybeSavedError) return true;
  const refusals = graphQLErrorExtensions(error);
  return refusals.length > 0
    ? refusals.some(({ code }) => NO_ANSWER_CODES.has(code))
    : !failedBeforeSending(error);
}

/**
 * Send `write`, retrying with the same request (and so the same id) while the
 * server reports the first attempt as still in progress. Any other failure is
 * the caller's to show, unchanged.
 */
export async function sendEntryWrite<T>(
  write: () => Promise<T>,
  wait: (ms: number) => Promise<void> = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms)),
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await write();
    } catch (error) {
      if (!isEntryWriteInProgress(error)) throw error;
      if (attempt >= RETRY_DELAYS_MS.length) {
        throw new EntryWriteMaybeSavedError();
      }
      await wait(RETRY_DELAYS_MS[attempt]);
    }
  }
}

/** A short, stable fingerprint of a JSON-able value. */
export function fingerprint(content: unknown): string {
  return fnv1a32(content).toString(16).padStart(8, "0");
}

/** What the screen knows of its entry, until a save of it is answered. */
const newDraft = () => ({
  nonce: null as string | null,
  /** The id that the last save went out with. */
  sent: null as string | null,
  /** The first save that got no answer: its id, and when it was sent. */
  unanswered: null as { requestId: string; since: number } | null,
});

/**
 * The screen's retry-safe write: `withRequestId(variables)` names a save,
 * `send` runs it with in-progress retries, and a save that may already have
 * landed refreshes the ledger's data as it is reported. The nonce renews once
 * a save is answered, not when one throws. The returned object is stable, so it
 * can sit in a callback's dependencies.
 *
 * Inside `send`, `withRequestId` throws {@link EarlierSaveError} instead of
 * naming a save so late that the server may have forgotten the id. `send`
 * throws it too when the server has the id with other content. `startAnother`
 * is the user's word that the next save is of another entry.
 */
export function useEntryWrite() {
  const client = useApolloClient();
  const draft = useRef(newDraft());
  const withRequestId = useCallback(
    <V extends object>(variables: V): V & { requestId: string } => {
      const { current } = draft;
      const { unanswered } = current;
      if (unanswered && Date.now() - unanswered.since > ID_KNOWN_MS) {
        throw new EarlierSaveError();
      }
      current.nonce ??= newRequestId("w");
      current.sent =
        unanswered?.requestId ?? `${current.nonce}-${fingerprint(variables)}`;
      return { ...variables, requestId: current.sent };
    },
    [],
  );
  const startAnother = useCallback(() => {
    draft.current = newDraft();
  }, []);
  const send = useCallback(
    async <T>(write: () => Promise<T>): Promise<T> => {
      const since = Date.now();
      try {
        const result = await sendEntryWrite(write);
        startAnother();
        return result;
      } catch (error) {
        const { current } = draft;
        if (current.sent !== null && mayHaveLanded(error)) {
          // The first one's time stays: that may be the one that arrived, and
          // the server forgets it first.
          current.unanswered ??= { requestId: current.sent, since };
        }
        const taken = isRequestIdTaken(error);
        if (taken || error instanceof EntryWriteMaybeSavedError) {
          // Not awaited: the form is held until this throws, and a read has no
          // time limit.
          void invalidateLedgerData(client, "entries");
        }
        throw taken ? new EarlierSaveError() : error;
      }
    },
    [client, startAnother],
  );
  return useMemo(
    () => ({ withRequestId, send, startAnother }),
    [withRequestId, send, startAnother],
  );
}
