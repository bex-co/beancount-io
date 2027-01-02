import { useCallback, useEffect, useMemo, useRef } from "react";
import { useApolloClient } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import type { AddEntryInput } from "@/graphql/definitions";
import {
  getNewLedgerErrorDetail,
  mayHaveBeenWritten,
} from "@/common/lib/errors/error-message";
import { EarlierSaveError } from "./earlier-save-error";
import { EntryWriteMaybeSavedError } from "./entry-write-maybe-saved-error";

/**
 * Retry-safe entry writes (w3-routine/m61). Every entry save sends a `requestId`; the
 * server returns the first result to a repeat of the same id and request
 * instead of writing it twice.
 *
 * The id is this form's nonce plus a fingerprint of what is being saved, so a
 * double submit or a retry of the same entry reuses it, while editing the entry
 * mints a new one. The nonce is renewed after a save and whenever the form is
 * opened again, so two genuinely identical entries saved one after the other
 * (two coffees at the same price) stay two entries. A save that throws keeps
 * it, one still in progress after every retry above all: the server may be
 * about to write that one (w23-routine/553).
 *
 * A form that saves one entry does so with `saveEntry`: once a save got no
 * answer, a changed entry goes out under that save's id too, and the server
 * takes one of them (w31-routine/784).
 */

/** Waits before retrying a write the server reports as still in progress. */
const RETRY_DELAYS_MS = [1000, 2000, 4000] as const;

/** Whether `error` is the server's "this requestId is still writing" answer. */
export function isEntryWriteInProgress(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      (gqlError) =>
        gqlError.extensions?.code === "CONFLICT" &&
        gqlError.extensions?.requestInProgress === true,
    )
  );
}

/**
 * Whether `error` is the server's refusal of an id that it has had with another
 * request. That one was written, is being written, or was never answered.
 */
export function isRequestIdTaken(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(
      ({ extensions }) =>
        extensions?.code === "VALIDATION_FAILED" &&
        extensions.field === "requestId",
    )
  );
}

/** Whether the save that threw `error` may have landed, or may still. */
export function gotNoAnswer(error: unknown): boolean {
  return (
    error instanceof EntryWriteMaybeSavedError || mayHaveBeenWritten(error)
  );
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

/** A short, stable fingerprint (FNV-1a, 32-bit) of a JSON-able value. */
export function fingerprint(content: unknown): string {
  const text = JSON.stringify(content) ?? "";
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * A fresh client request id. `crypto.randomUUID` exists only in secure
 * contexts, so a plain-HTTP self-hosted dashboard falls back to time and
 * randomness; ledger creation uses the same ids.
 */
export function newRequestId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** The `open` entries a save went out with, and whether it may have landed. */
type SentOpens = { opens: readonly AddEntryInput[]; unsettled: boolean };

/**
 * The refusals an entry or a new ledger gets once the server has looked for the
 * earlier try under its id, so they settle that one too. Any other can come
 * before the look: an ended session, a rate limit, a proxy's 4xx.
 */
const SETTLING_REFUSALS: ReadonlySet<unknown> = new Set([
  "BAD_USER_INPUT",
  "CONFLICT",
  "OPERATION_NOT_ALLOWED",
  "RESOURCE_LIMIT_REACHED",
  "UNBALANCED",
  "VALIDATION_FAILED",
]);

/** Whether a refused write says that no earlier try under its id was made. */
export function settlesEarlierTry(error: unknown): boolean {
  return (
    CombinedGraphQLErrors.is(error) &&
    error.errors.some(({ extensions }) =>
      SETTLING_REFUSALS.has(extensions?.code),
    )
  );
}

/** Whether a save, or an earlier try of it, may have landed, or may still. */
function isUnsettled(error: unknown, wasUnsettled: boolean): boolean {
  return gotNoAnswer(error) || (wasUnsettled && !settlesEarlierTry(error));
}

/**
 * How long the server is sure to know an id: 24 hours from the save
 * (`runIdempotentEntryWrite` in `backend-cluster/backend-v2`), less an hour
 * for a save that took its time.
 */
const ID_KNOWN_MS = 23 * 60 * 60 * 1000;

/**
 * The saves of one entry that got no answer. They all went out under one id,
 * so that the ledger holds one of them at most.
 */
type OpenSaves = {
  ledgerId: string;
  requestId: string;
  /** When the first one was sent. */
  since: number;
  days: string[];
  /** What each one sent, as JSON. */
  contents: string[];
};

/** The Journal's Time filter for the days from the first to the last one. */
function timeOf(days: readonly string[]): string {
  const sorted = [...days].sort();
  const [first, last] = [sorted[0], sorted.at(-1)];
  return first === last ? first : `${first} - ${last}`;
}

/** What the hook knows of the entry being saved, until a save is answered. */
const newDraft = () => ({
  nonce: null as string | null,
  /** Set by `saveEntry`. */
  openSaves: null as OpenSaves | null,
  /** By the rest of the request, as JSON. */
  opens: new Map<string, SentOpens>(),
  /** The opens of the save that `send` is about to run. */
  latest: null as SentOpens | null,
  /** What the ledger last refused for the errors it would add, as JSON. */
  refused: null as string | null,
  /** The refused save that the user wants all the same, as JSON. */
  allowed: null as string | null,
});

/**
 * The form's retry-safe write: `withRequestId(variables)` names a save, `send`
 * runs it with in-progress retries, and a save that may already have landed
 * refreshes the active queries, the journal among them.
 * The nonce renews once a save is answered, not when one throws. The returned
 * object is stable, so it can sit in a callback's dependencies.
 *
 * A dialog that stays mounted while it is closed passes `open`, so that each
 * opening has a nonce of its own. It names the save before `send`, not inside
 * it: a retry after the dialog closed would otherwise carry another id.
 *
 * An entry that also opens its accounts asks `keepOpens(rest, opens)` which
 * `open` entries to send, `rest` being all else the request holds. The account
 * list says which are missing, and it changes once a save whose answer was
 * lost has landed: the same entry would go out without its `open`, as another
 * request, and be written twice (w23-routine/557). So until such a save is
 * settled, the same `rest` keeps the opens it was sent with. A refusal settles
 * it: another tab may have opened the account, and the same request would then
 * be refused for ever.
 *
 * `saveEntry` does all of `withRequestId` and `send` for a form that saves one
 * entry, dated `day`. While an earlier save of it is open, the entry may have
 * been changed since, and both would be in the ledger. So it goes out under
 * the id of that save. The server writes it when that one never arrived, and
 * refuses it when that one was written, is being written, or was never
 * answered by the ledger either. That throws `EarlierSaveError`, as does a
 * save so late that the server may have forgotten the id. `startAnother` is
 * the user's word that this is another entry, and `mayBeSaved` tells whether a
 * save is open (w31-routine/784).
 *
 * The ledger refuses an entry that would add an error, and names the error. The
 * entry may be right all the same. `allowRefused` is the user's word for that,
 * and holds for what was refused: the next save goes out with `allowInvalid`
 * only if it is the same to the letter, and anything else is checked as ever
 * (w31-routine/807). `saveEntry` does this by itself; a form that sends in calls
 * of its own names each through `withAllowance`, and tells `noteRefusal` of a
 * failure.
 */
export function useEntryWrite(open = true) {
  const client = useApolloClient();
  const draft = useRef(newDraft());
  useEffect(() => {
    if (!open) draft.current = newDraft();
  }, [open]);
  const keepOpens = useCallback(
    (
      rest: object,
      opens: readonly AddEntryInput[],
    ): readonly AddEntryInput[] => {
      const key = JSON.stringify(rest);
      const before = draft.current.opens.get(key);
      // Sent without one, it has none to keep: the user asked for it since.
      const save =
        before?.unsettled && before.opens.length > 0
          ? before
          : { opens, unsettled: false };
      draft.current.opens.set(key, save);
      draft.current.latest = save;
      return save.opens;
    },
    [],
  );
  const withRequestId = useCallback(
    <V extends object>(variables: V): V & { requestId: string } => {
      draft.current.nonce ??= newRequestId();
      return {
        ...variables,
        requestId: `${draft.current.nonce}-${fingerprint(variables)}`,
      };
    },
    [],
  );
  const withAllowance = useCallback(
    <V extends object>(variables: V): V & { allowInvalid?: true } =>
      draft.current.allowed === JSON.stringify(variables)
        ? { ...variables, allowInvalid: true }
        : variables,
    [],
  );
  const noteRefusal = useCallback((error: unknown, variables: object) => {
    draft.current.refused = getNewLedgerErrorDetail(error)
      ? JSON.stringify(variables)
      : null;
  }, []);
  const allowRefused = useCallback(() => {
    draft.current.allowed = draft.current.refused;
  }, []);
  const send = useCallback(
    async <T>(write: () => Promise<T>): Promise<T> => {
      const save = draft.current.latest;
      try {
        const result = await sendEntryWrite(write);
        draft.current = newDraft();
        return result;
      } catch (error) {
        if (save) save.unsettled = isUnsettled(error, save.unsettled);
        if (gotNoAnswer(error) || isRequestIdTaken(error)) {
          const refresh = client
            .refetchQueries({ include: "active" })
            .catch(() => {});
          // Without a connection, or behind a slow server, the message does
          // not wait for it.
          if (error instanceof EntryWriteMaybeSavedError) await refresh;
        }
        throw error;
      }
    },
    [client],
  );
  const saveEntry = useCallback(
    async <V extends { ledgerId: string }, T>(
      day: string,
      entry: V,
      write: (
        variables: V & { requestId: string; allowInvalid?: true },
      ) => Promise<T>,
      mayHaveLanded: (error: unknown) => boolean = gotNoAnswer,
    ): Promise<T> => {
      const saving = draft.current;
      const variables = withAllowance(entry);
      const content = JSON.stringify(variables);
      const named = withRequestId(variables);
      const now = Date.now();
      const { ledgerId } = variables;
      const earlier =
        saving.openSaves?.ledgerId === ledgerId ? saving.openSaves : null;
      if (earlier) {
        if (now - earlier.since > ID_KNOWN_MS)
          throw new EarlierSaveError(timeOf(earlier.days));
        named.requestId = earlier.requestId;
      }
      try {
        return await send(() => write(named));
      } catch (error) {
        noteRefusal(error, entry);
        if (isRequestIdTaken(error))
          throw new EarlierSaveError(timeOf(earlier?.days ?? [day]));
        if (mayHaveLanded(error)) {
          saving.openSaves = {
            ledgerId,
            requestId: named.requestId,
            since: earlier?.since ?? now,
            days: [...(earlier?.days ?? []), day],
            contents: [...(earlier?.contents ?? []), content],
          };
        } else if (
          // Of another content it says nothing: the server may refuse that
          // before it looks for the earlier save.
          settlesEarlierTry(error) &&
          earlier?.contents.every((sent) => sent === content)
        ) {
          saving.openSaves = null;
        }
        throw error;
      }
    },
    [withRequestId, withAllowance, noteRefusal, send],
  );
  const startAnother = useCallback(() => {
    draft.current = newDraft();
  }, []);
  const mayBeSaved = useCallback(() => draft.current.openSaves !== null, []);
  return useMemo(
    () => ({
      keepOpens,
      withRequestId,
      send,
      saveEntry,
      startAnother,
      mayBeSaved,
      withAllowance,
      noteRefusal,
      allowRefused,
    }),
    [
      keepOpens,
      withRequestId,
      send,
      saveEntry,
      startAnother,
      mayBeSaved,
      withAllowance,
      noteRefusal,
      allowRefused,
    ],
  );
}
