import { useCallback, useEffect, useRef, useState } from "react";
import { NetworkStatus, isNetworkRequestSettled } from "@apollo/client";

/**
 * A paged list re-runs its first page when the app returns to the foreground,
 * a tab regains focus or any write invalidates the ledger, which replaces the
 * rows the reader had scrolled to with the newest page and throws away their
 * place (w21/526). This keeps the depth the reader reached, and asks for the
 * rows beyond the first page again once it lands.
 *
 * Until those rows are back the list keeps showing the rows it had
 * (w23-routine/375). Rendered for one round trip, the first page alone made
 * the content shorter than the reader's offset: iOS clamped the offset to the
 * new end, and the restored rows then landed below it, about a page under
 * the row the reader was on.
 */

/** Rows one restore asks for at most, so a deep list returns in a few reads. */
const RESTORE_CHUNK = 100;

export type DepthState = {
  listKey: string;
  /** The most rows the reader has had on screen for this list. */
  depth: number;
  prevStatus: NetworkStatus | undefined;
  /** A pull to refresh asked for the first page: do not restore past it. */
  forgetting: boolean;
  /** The restore last asked for, so a failed one is not repeated in a loop. */
  attempted: string | null;
  /**
   * The first page was re-run under rows the reader had: show those until the
   * rows beyond the first page are back, or the restore gives up.
   */
  holding: boolean;
  /** Restores asked for that have not settled yet. */
  pending: number;
};

export type DepthInput = {
  listKey: string;
  count: number;
  total: number;
  networkStatus: NetworkStatus;
};

export type DepthPlan = {
  state: DepthState;
  /** The first page was re-run and landed. */
  reloaded: boolean;
  /** Rows to fetch from the end of what is shown, or null. */
  restoreLimit: number | null;
};

export function initialDepthState(listKey = ""): DepthState {
  return {
    listKey,
    depth: 0,
    prevStatus: undefined,
    forgetting: false,
    attempted: null,
    holding: false,
    pending: 0,
  };
}

export function planDepth(prev: DepthState, input: DepthInput): DepthPlan {
  const { count, total, networkStatus } = input;
  const state =
    prev.listKey === input.listKey ? prev : initialDepthState(input.listKey);
  const reloaded =
    state.prevStatus === NetworkStatus.refetch &&
    networkStatus === NetworkStatus.ready;
  const next = { ...state, prevStatus: networkStatus, holding: false };

  if (state.forgetting) {
    if (reloaded) {
      next.forgetting = false;
      next.depth = count;
    } else if (
      state.prevStatus === NetworkStatus.refetch &&
      networkStatus === NetworkStatus.error
    ) {
      next.forgetting = false;
    }
    return { state: next, reloaded, restoreLimit: null };
  }

  next.depth = Math.min(Math.max(state.depth, count), Math.max(total, count));
  // A reload replaced the rows the last restore was asked for, so that
  // attempt no longer describes this data: clear it and ask again. Without a
  // reload the attempt stands, so a restore that returned nothing is still
  // not repeated in a loop.
  if (reloaded) {
    next.attempted = null;
  }
  const short = count > 0 && count < next.depth;
  let restoreLimit: number | null = null;
  if (short && networkStatus === NetworkStatus.ready) {
    const key = `${count}->${next.depth}`;
    if (next.attempted !== key) {
      next.attempted = key;
      restoreLimit = Math.min(next.depth - count, RESTORE_CHUNK);
    }
  }
  // Held from the reload until the list is back at depth. A restore that
  // settles short (it failed, or the rows are gone) lets go, so fresh rows
  // replace the held ones and nothing deleted elsewhere lingers.
  next.holding =
    short &&
    (reloaded ||
      restoreLimit !== null ||
      (state.holding &&
        (state.pending > 0 || !isNetworkRequestSettled(networkStatus))));
  return { state: next, reloaded, restoreLimit };
}

/** The reader asked for the first page (pull to refresh): drop the depth. */
export function forgetDepth(state: DepthState): DepthState {
  return {
    ...state,
    depth: 0,
    forgetting: true,
    attempted: null,
    holding: false,
  };
}

/** A restore was asked for this list. */
export function restoreStarted(state: DepthState): DepthState {
  return { ...state, pending: state.pending + 1 };
}

/** A restore asked for `listKey` settled, whether it brought rows or not. */
export function restoreSettled(state: DepthState, listKey: string): DepthState {
  if (state.listKey !== listKey) return state;
  return { ...state, pending: Math.max(0, state.pending - 1) };
}

export type LoadedDepthInput<Row> = {
  listKey: string;
  /** The rows the query holds now. */
  rows: Row[];
  total: number;
  networkStatus: NetworkStatus;
};

export type LoadedDepth<Row> = {
  /**
   * The rows to render: the query's, or while page one is re-run under a
   * deeper list, the rows the reader had until the rest is back. Page with
   * the query's own rows, never these.
   */
  rows: Row[];
  /** Call before a pull to refresh refetches. */
  forget: () => void;
};

/**
 * @param restore fetches `limit` rows after the ones the query holds,
 *   ignoring a stale "couldn't load more" state. Return its promise: the held
 *   rows are let go once it settles short.
 * @param onReload runs whenever the first page is re-run and lands, so a
 *   leftover paging failure is cleared.
 */
export function useLoadedDepth<Row>(
  input: LoadedDepthInput<Row>,
  restore: (limit: number) => unknown,
  onReload?: () => void,
): LoadedDepth<Row> {
  const stateRef = useRef(initialDepthState(input.listKey));
  /** The rows last rendered while nothing was held. */
  const shownRef = useRef(input.rows);
  const restoreRef = useRef(restore);
  restoreRef.current = restore;
  const reloadRef = useRef(onReload);
  reloadRef.current = onReload;
  // Bumped when a restore settles, to plan again with what it left.
  const [settled, setSettled] = useState(0);
  const { listKey, rows, total, networkStatus } = input;

  // Decided while rendering, so the first page alone never reaches the
  // screen; the effect below commits the same plan.
  const holding = planDepth(stateRef.current, {
    listKey,
    count: rows.length,
    total,
    networkStatus,
  }).state.holding;

  useEffect(() => {
    const plan = planDepth(stateRef.current, {
      listKey,
      count: rows.length,
      total,
      networkStatus,
    });
    stateRef.current = plan.state;
    if (!plan.state.holding) shownRef.current = rows;
    if (plan.reloaded) reloadRef.current?.();
    if (plan.restoreLimit) {
      stateRef.current = restoreStarted(stateRef.current);
      Promise.resolve(restoreRef.current(plan.restoreLimit))
        .catch(() => undefined)
        .finally(() => {
          stateRef.current = restoreSettled(stateRef.current, listKey);
          setSettled((n) => n + 1);
        });
    }
  }, [listKey, rows, total, networkStatus, settled]);

  const forget = useCallback(() => {
    stateRef.current = forgetDepth(stateRef.current);
  }, []);

  return { rows: holding ? shownRef.current : rows, forget };
}

/** Page one is being read again: the rows a page would follow are replaced. */
function readsPageOne(status: NetworkStatus | undefined): boolean {
  return (
    status === NetworkStatus.loading ||
    status === NetworkStatus.setVariables ||
    status === NetworkStatus.refetch ||
    status === NetworkStatus.poll
  );
}

type PageRequest = {
  /**
   * Read in `updateQuery` before merging, with the rows the query holds:
   * whether the page still follows them. Not once the list changed or page
   * one was read again since it was asked for, nor when the list no longer
   * holds exactly the rows it was asked after. Return `prev` when it does not.
   */
  fits: (held: readonly unknown[] | null | undefined) => boolean;
  /** Call once the request has settled, merged or not. */
  end: () => void;
};

/**
 * A load-more page belongs to the rows it was asked after (w23-routine/376).
 * Apollo merges a page into whatever the query holds when it lands. A page
 * still on its way when page one was read again (a pull, a return to the
 * app, a tab's return, a save) was appended to the new first page, leaving a
 * gap, or to the rows the restore had brought back, repeating them. That
 * read also ends the `fetchMore` network status while the page is still on
 * its way, so a second page for the same rows could start, share the
 * request, and land twice.
 */
export type PageGate = {
  /**
   * A page asked for after the first `offset` rows, or null while another
   * page of this list is still on its way.
   */
  start: (offset: number) => PageRequest | null;
  /** Notes the list and its network status as each render sees them. */
  observe: (listKey: string, networkStatus: NetworkStatus) => void;
};

export function createPageGate(listKey: string): PageGate {
  let shown = listKey;
  let status: NetworkStatus | undefined;
  /** Bumped whenever the rows a page would follow are replaced. */
  let generation = 0;
  let pending: { generation: number } | null = null;
  return {
    observe(nextKey, nextStatus) {
      if (
        nextKey !== shown ||
        (readsPageOne(nextStatus) && !readsPageOne(status))
      ) {
        generation += 1;
      }
      shown = nextKey;
      status = nextStatus;
    },
    start(offset) {
      // A page asked for before the last re-read no longer holds up this one.
      if (pending?.generation === generation) return null;
      const request = { generation };
      pending = request;
      return {
        fits: (held) =>
          request.generation === generation && (held?.length ?? 0) === offset,
        end: () => {
          if (pending === request) pending = null;
        },
      };
    },
  };
}

/**
 * One load-more page at a time for the list on screen, each merged only into
 * the rows it was asked after. Observed while rendering, before any effect
 * runs, so a page that lands just after page one's re-read began is already
 * told apart.
 */
export function usePageGate(
  listKey: string,
  networkStatus: NetworkStatus,
): PageGate {
  const gateRef = useRef<PageGate | null>(null);
  gateRef.current ??= createPageGate(listKey);
  gateRef.current.observe(listKey, networkStatus);
  return gateRef.current;
}
