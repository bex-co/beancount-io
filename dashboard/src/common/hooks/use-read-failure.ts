import { useEffect, useRef } from "react";
import { NetworkStatus } from "@apollo/client";
import { isDraftSessionError } from "@/common/apollo/links/auth-error-link";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { isReadRefusal } from "@/common/lib/errors/error-message";

/** What a `useQuery` result says about its read. */
interface Read<E> {
  /**
   * The query's own `data`, never `previousData`: Apollo keeps it through a
   * failed refetch and drops it when a variable changes, so it always belongs
   * to the ledger and the filters on screen.
   */
  data: unknown;
  loading: boolean;
  error?: E;
  refetch: () => Promise<unknown> | void;
}

/**
 * Why a read leaves the view with nothing to show: a failure with no `data`
 * for the current ledger and filters, or a refusal by the server. A refusal
 * because the session has ended does not count while a draft on the page asks
 * its user to sign in again: the error view would take the draft's place.
 */
export function lostReadError<E>({
  data,
  error,
}: Pick<Read<E>, "data" | "error">) {
  const refused = isReadRefusal(error) && !isDraftSessionError(error);
  return data == null || refused ? error : undefined;
}

/** The view shows what this read answered before, while it reads it again. */
const isReadAgain = ({ data, loading }: Read<unknown>) =>
  loading && data != null;

/**
 * Reads each again. Pending until all have settled, also when one fails while
 * another is pending, so a Try Again stays busy that long.
 */
export async function refetchAll(reads: readonly Read<unknown>[]) {
  const results = await Promise.allSettled(reads.map((read) => read.refetch()));
  const rejected = results.find((result) => result.status === "rejected");
  if (rejected) throw rejected.reason;
}

/**
 * What a view does when `reads`, all of which it needs, fail.
 *
 * A failed refresh keeps the content: the page's one toast reports it, and
 * its Try Again repeats the reads that failed. For a read that is lost
 * ({@link lostReadError}), `failure` is set for the error view in place, with
 * its own Try Again (`useQueryRetry`, which also explains `scope`).
 *
 * `empty`: the content is an empty list. It is not kept, since it would go on
 * saying that there is nothing. `optional`: reads the view can do without,
 * as in {@link useOptionalRead}, repeated by either Try Again.
 *
 * Render `failure` first, and the loading view only while `data` is missing.
 */
export function useReadFailure<E>(
  reads: readonly Read<E>[],
  {
    optional = [],
    empty = false,
    scope,
  }: {
    optional?: readonly Read<unknown>[];
    empty?: boolean;
    scope?: string;
  } = {},
) {
  const isStale = (read: Read<unknown>) =>
    Boolean(read.error) && !lostReadError(read);
  const refetch = () =>
    refetchAll([...reads, ...optional].filter(({ error }) => error));

  const lost = reads.find(lostReadError);
  const stale = lost ? undefined : [...reads, ...optional].find(isStale);
  useRefreshFailedToast(stale?.error, () => void refetch().catch(() => {}), {
    stay: true,
    reading: [...reads, ...optional].some(isReadAgain),
  });
  return useQueryRetry(
    lost?.error ?? (empty ? reads.find(isStale)?.error : undefined),
    refetch,
    scope,
  );
}

/**
 * For a read the view can do without: a first failure is silent, so it raises
 * no toast on every visit, and a later one is reported while the view shows
 * what was read before. Returns the read. `stay` as in
 * {@link useRefreshFailedToast}.
 */
export function useOptionalRead<R extends Read<unknown>>(
  read: R,
  { stay = true } = {},
): R {
  useRefreshFailedToast(
    lostReadError(read) ? undefined : read.error,
    () => void refetchAll([read]).catch(() => {}),
    { stay, reading: isReadAgain(read) },
  );
  return read;
}

/**
 * Whether a list shown page by page waits for its read. Rows on screen stay
 * while the same page is read again; those of a page or filter chosen now wait
 * until it was read, also when they are cached.
 */
export function isPagePending(
  { loading, networkStatus }: { loading: boolean; networkStatus?: number },
  empty: boolean,
) {
  return loading && (empty || networkStatus === NetworkStatus.setVariables);
}

/**
 * The data of `reads` as one answer, for content computed from all of them:
 * new rows are never combined with older prices. While one is read again, and
 * when that fails, this is the last answer they gave together. A read may hold
 * partial `data` until it has settled.
 *
 * The answer is kept only for the same `scope`, which names the ledger and
 * every filter, and only while each read still has data for its variables.
 */
export function useReadsTogether<const T extends readonly unknown[]>(
  reads: {
    readonly [K in keyof T]: { data?: T[K]; loading: boolean; error?: unknown };
  },
  scope: string,
): { readonly [K in keyof T]: T[K] | undefined } | undefined {
  type Answer = { readonly [K in keyof T]: T[K] | undefined };
  const last = useRef<{ scope: string; answer: Answer }>(undefined);
  const settled = reads.every(({ loading, error }) => !loading && !error);
  const answer = reads.map(({ data }) => data) as unknown as Answer;
  useEffect(() => {
    if (settled) last.current = { scope, answer };
  });
  if (settled) return answer;
  const held = reads.every(
    ({ data, loading, error }) => data != null || !(loading || error),
  );
  // What was last on screen. State would hold it too, at the price of another
  // render of the whole page for each read.
  // eslint-disable-next-line react-hooks/refs
  const kept = held && last.current?.scope === scope ? last.current : undefined;
  return kept?.answer;
}

/** {@link useReadsTogether}, with what to do when one of them fails. */
export function useCombinedRead<const T extends readonly unknown[]>(
  reads: {
    readonly [K in keyof T]: Read<unknown> & { data?: T[K]; loading: boolean };
  },
  scope: string,
) {
  const data = useReadsTogether<T>(reads, scope);
  const { failure, retrying, retry } = useReadFailure(
    reads.map((read) => ({ ...read, data })),
    { scope },
  );
  return { data, failure, retrying, retry };
}
