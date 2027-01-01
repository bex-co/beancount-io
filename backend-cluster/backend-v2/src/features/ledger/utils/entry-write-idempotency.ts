import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import {
  type IdempotencyRecord,
  type IdempotencyStore,
  redisIdempotencyStore,
} from "@/foundation/redis/redis-idempotency";
import { CACHE_KEYS, TTL } from "@/shared/cache";
import {
  ConflictError,
  DomainError,
  InternalServerError,
  ServiceUnavailableError,
  UnconfirmedWriteError,
  ValidationError,
} from "@/shared/errors";
import { logger } from "@/shared/logger";
import { CREATE_REQUEST_ID_MAX } from "@/features/ledger/setup/build-ledger";
import {
  explainUnconfirmed,
  REPEAT_UNDER_ID_HINT,
  UNPROTECTED_HINTS,
  unrecordedIdHint,
} from "@/features/ledger/utils/unconfirmed-write";

const idempotencyLogger = logger.child({ module: "entry-write-idempotency" });

/** The longest accepted `requestId`, the same bound ledger creation uses. */
export const ENTRY_REQUEST_ID_MAX = CREATE_REQUEST_ID_MAX;

/**
 * Refuse an empty, whitespace-only, or oversized `requestId` before touching
 * Redis or executing a write (w21/203, w31-routine/044). Kept verbatim — never
 * silently trimmed — so an agent sending `"   "` learns its key was blank
 * rather than silently disabling idempotency or colliding on a blank key.
 */
export function assertRequestId(requestId: string): void {
  // Characters (code points), as the refusal names them: a UTF-16 length
  // within the bound holds at most that many characters, so only a longer
  // id needs counting.
  const characters =
    requestId.length > ENTRY_REQUEST_ID_MAX
      ? [...requestId].length
      : requestId.length;
  if (characters < 1 || characters > ENTRY_REQUEST_ID_MAX) {
    throw new ValidationError(
      "requestId",
      `requestId must be 1-${ENTRY_REQUEST_ID_MAX} characters`,
    );
  }
  if (requestId.trim().length < 1) {
    throw new ValidationError("requestId", "requestId must not be blank");
  }
}

/** What every surface says about the field, so REST, GraphQL, and MCP agree. */
export const ENTRY_REQUEST_ID_DESCRIPTION =
  "Client-generated retry key, 1-200 characters. Send a new one per write and reuse it only to retry the same write: within 24 hours the same id and request return the first result without writing again; the same id with a different request is refused (VALIDATION_FAILED); a repeat while the first attempt is still writing is CONFLICT, so wait and retry with the same id. Omitted, the write is not deduplicated.";

/**
 * A request as plain data with its object keys sorted and absent fields
 * (`undefined` or `null`) dropped. Each surface builds the request in its own
 * key order — GraphQL's posting input puts `units` before `account`, zod keeps
 * the caller's — so hashing the objects as built refused a replay of the same
 * write from another surface (w1/220).
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value === null || typeof value !== "object") return value;
  // A Date (or anything else with its own JSON form) hashes as JSON writes it.
  const { toJSON } = value as { toJSON?: () => unknown };
  if (typeof toJSON === "function") return canonical(toJSON.call(value));
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => {
        const field = (value as Record<string, unknown>)[key];
        return field !== undefined && field !== null;
      })
      .sort()
      .map((key) => [key, canonical((value as Record<string, unknown>)[key])]),
  );
}

/**
 * Canonical SHA-256 fingerprint of an idempotent request: object keys are
 * recursively sorted and `undefined`/`null` fields are omitted, so equivalent
 * payloads from REST, GraphQL, and MCP hash identically (w1/220, w31-routine/503).
 */
export function idempotencyRequestHash(value: unknown): string {
  return createHash("sha256")
    .update(JSON.stringify(canonical(value)))
    .digest("hex");
}

/**
 * The refusal of a repeat that arrives while the first attempt with its
 * `requestId` is still running, for entry writes and ledger creation alike.
 * `requestInProgress` and `reasonCode` are the machine-readable markers a
 * client retries on, the same on REST, GraphQL and MCP (w31-routine/391); the wording
 * may change. Every other CONFLICT either has a `reasonCode` of its own or
 * none, and never `requestInProgress`.
 */
export function requestInProgressConflict(
  resource: string,
  reason: string,
  hint: string,
): ConflictError {
  return new ConflictError(resource, reason, {
    reasonCode: "REQUEST_IN_PROGRESS",
    requestInProgress: true,
    hint,
  });
}

/** The refusal for an id already used with another request, preview or commit. */
function assertSameRequest(
  record: IdempotencyRecord,
  requestHash: string,
): void {
  if (record.requestHash !== requestHash) {
    throw new ValidationError(
      "requestId",
      "requestId was already used with a different write request",
    );
  }
}

/**
 * What a preview says when its id already committed the same request: its
 * commit returns that first result and writes nothing (w31-routine/136).
 */
export function replayedPreviewMessage(
  commit: string | undefined,
  verb: "add" | "change" | "delete" = "add",
): string {
  return `Would ${verb} nothing: this requestId already made this write${commit ? ` in commit ${commit}` : ""}, so the commit returns that result and writes nothing again`;
}

/**
 * What a write under a `requestId` knows of the attempts it already made: the
 * ones it sent and got no answer to, which may have committed. `E` is whatever
 * the writer needs to find out. It asks about each before it writes, and sends
 * its own commit with {@link sendCommit} (w23-routine/548).
 */
export interface EntryWriteRun<E> {
  readonly unanswered: E[];
}

/**
 * Whether a commit request failed without saying what became of it. Every
 * other refusal is the ledger's word that nothing was written, and a request
 * that never went out wrote nothing.
 */
function mayHaveCommitted(error: unknown): boolean {
  if (error instanceof ServiceUnavailableError) return !error.notSent;
  return (
    !(error instanceof DomainError) || error instanceof InternalServerError
  );
}

/**
 * Send one commit, keeping `evidence` of it in `run` unless the ledger refuses
 * it. Without a `run` (no `requestId`, or no store) it is only sent.
 */
export async function sendCommit<E, T>(
  run: EntryWriteRun<E> | undefined,
  evidence: E,
  send: () => Promise<T>,
): Promise<T> {
  // An earlier attempt with the same evidence is not this one's to forget.
  if (!run || run.unanswered.some((e) => isDeepStrictEqual(e, evidence))) {
    return send();
  }
  run.unanswered.push(evidence);
  try {
    return await send();
  } catch (error) {
    if (!mayHaveCommitted(error)) run.unanswered.pop();
    throw error;
  }
}

/**
 * Make a write whose attempts `run` holds. An outage that ends it while one of
 * them may be in the ledger is no plain outage, also when a repeat met it on
 * the way to asking about an earlier one (w31-routine/791).
 */
export async function unconfirmedWhileOpen<T>(
  run: EntryWriteRun<unknown> | undefined,
  write: () => Promise<T>,
): Promise<T> {
  try {
    return await write();
  } catch (error) {
    throw run?.unanswered.length &&
      error instanceof ServiceUnavailableError &&
      !(error instanceof UnconfirmedWriteError)
      ? new UnconfirmedWriteError("Ledger API")
      : error;
  }
}

/**
 * Run an entry write at most once per `requestId` (w3-routine/m61, owner decision
 * 2026-11-02, after ledger creation's ADR026 contract).
 *
 * - No `requestId`: the write runs exactly as before and the store is never
 *   touched.
 * - The same id and request within 24 hours returns the first result without
 *   writing again; the same id with a different request is refused; a repeat
 *   while the first attempt runs is a retryable conflict.
 * - A write that throws, or whose result `committed` rejects, committed
 *   nothing, so its id is released and a retry runs again. The exception is a
 *   commit that was sent and never answered: the id keeps what `run` holds of
 *   it, and a retry finds out whether it landed before it writes. The retry
 *   need not wait for an attempt that may still be running: both commit
 *   against the file versions they read, so the repository takes only one.
 * - An unavailable store never stops a save: the write proceeds unprotected,
 *   exactly as it would without an id, and the miss is logged.
 *
 * A crash after the commit but before the record is marked done leaves it in
 * progress: retries get the conflict, never a duplicate.
 *
 * A dry run (`preview`) writes nothing, so it records nothing, but it answers
 * as its commit would, or a `valid: true` preview resent without `dry_run`
 * fails on an argument the preview accepted (w1/195, w31-routine/136): it refuses a
 * malformed id, and an id already used with a different request; and when the
 * id already committed this same request it returns `preview.replay(first)`
 * instead of projecting a second copy, because the commit would return `first`
 * and write nothing. An id still in progress, or an unavailable store, previews
 * as usual.
 */
export async function runIdempotentEntryWrite<T, E = never>(params: {
  userId: string;
  ledgerId: string;
  /** Which write: part of the fingerprint, so one id never spans two kinds. */
  operation: keyof typeof UNPROTECTED_HINTS;
  requestId: string | null | undefined;
  /** The write's input, as the service normalized it; transport details excluded. */
  request: unknown;
  /** `run` is absent when no record is kept: no `requestId`, a preview, or no store. */
  write: (run?: EntryWriteRun<E>) => Promise<T>;
  /** Whether a result that did not throw committed; a refusal is not stored. */
  committed: (result: T) => boolean;
  /**
   * Set on a dry run. `replay` turns the result the commit would replay into
   * what the preview answers.
   */
  preview?: { replay: (first: T) => T };
  store?: IdempotencyStore;
}): Promise<T> {
  const { operation, requestId, write } = params;
  const unprotected = UNPROTECTED_HINTS[operation];
  if (requestId === undefined || requestId === null) {
    return explainUnconfirmed(unprotected, write);
  }
  assertRequestId(requestId);

  const store = params.store ?? redisIdempotencyStore;
  const key = CACHE_KEYS.ledger.entryWriteRequest(
    params.userId,
    params.ledgerId,
    requestId,
  );
  const requestHash = idempotencyRequestHash([operation, params.request]);

  if (params.preview) {
    const record = await store.peek(key);
    if (record) assertSameRequest(record, requestHash);
    if (record?.status === "done") {
      return params.preview.replay(record.result as T);
    }
    return write();
  }

  const claim = await store.claim(key, requestHash, TTL.HOUR_24);
  if (claim === undefined) {
    idempotencyLogger.warn("Entry write proceeding without idempotency", {
      operation,
    });
    return explainUnconfirmed(unrecordedIdHint(operation), write);
  }
  if (!claim.claimed) {
    assertSameRequest(claim.record, requestHash);
    if (claim.record.status === "done") return claim.record.result as T;
    throw requestInProgressConflict(
      "Entry write",
      "A write with this requestId is still in progress",
      "Wait a few seconds and repeat the same call with the same requestId: once the first attempt finishes it returns that result, or that attempt's refusal. Send a new requestId only for a different write.",
    );
  }

  const run: EntryWriteRun<E> = {
    unanswered: [...(claim.unanswered as readonly E[])],
  };
  const letGo = () =>
    run.unanswered.length > 0
      ? store.park(key, requestHash, run.unanswered, TTL.HOUR_24)
      : store.release(key);
  let result: T;
  try {
    result = await write(run);
  } catch (error) {
    await letGo();
    if (!(error instanceof UnconfirmedWriteError)) throw error;
    throw error.withHint(
      run.unanswered.length > 0 ? REPEAT_UNDER_ID_HINT : unprotected,
    );
  }
  if (!params.committed(result)) {
    await letGo();
    return result;
  }
  await store.complete(key, requestHash, result, TTL.HOUR_24);
  return result;
}
