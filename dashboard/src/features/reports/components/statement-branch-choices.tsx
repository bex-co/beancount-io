import { useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { useHydrated, useLocation, useNavigate } from "@tanstack/react-router";
import {
  keepStatementBranchKey,
  newStatementBranchKey,
} from "@/common/lib/statement-branch-key";
import {
  StatementBranchContext,
  type StatementBranchState,
  type TableChoices,
} from "./statement-branch-context";

function readTables(storageKey: string | undefined): TableChoices {
  if (!storageKey) return {};
  try {
    return JSON.parse(sessionStorage.getItem(storageKey) ?? "null") ?? {};
  } catch {
    return {};
  }
}

/**
 * Keep expansion choices above the figures, which unmount during a read.
 * Key them by browser history entry so Back can restore the tree before
 * restoring the scroll offset, and a new visit starts from the defaults.
 */
export function StatementBranchChoices({ children }: { children: ReactNode }) {
  const { pathname, state: history } = useLocation();
  const navigate = useNavigate();
  const hydrated = useHydrated();
  const index = history.__TSR_index;
  const historyKey = history.statementBranchKey ?? history.__TSR_key;
  const storageKeyOf = (key: string) =>
    `beancount.statementBranches.${encodeURIComponent(pathname)}.${key}`;
  const enter = () => {
    // The entry the router emptied (below) has no key to store choices under:
    // it gets one here, which the effect below writes into its history state.
    const madeKey =
      hydrated && !historyKey ? newStatementBranchKey() : undefined;
    const key = historyKey ?? madeKey;
    const storageKey = hydrated && key ? storageKeyOf(key) : undefined;
    return {
      pathname,
      index,
      historyKey,
      hydrated,
      madeKey,
      storageKey,
      tables: readTables(storageKey),
    };
  };
  const [entry, setEntry] = useState(enter);

  const { madeKey } = entry;
  useEffect(() => {
    if (!madeKey) return;
    void navigate({
      to: ".",
      search: true,
      hash: true,
      replace: true,
      state: (previous) => keepStatementBranchKey(previous, madeKey),
      resetScroll: false,
      hashScrollIntoView: false,
    });
  }, [madeKey, navigate]);

  // Object.is, not ===: TanStack Router 1.167 can leave the stack index
  // undefined, then NaN (its first commit after opening a link it re-encodes
  // empties the live history.state, and later entries count from undefined). NaN !== NaN
  // re-ran this update on every render until React gave up (#301), taking
  // every statement page down.
  const sameIndex = Object.is(entry.index, index);
  if (
    entry.pathname !== pathname ||
    !sameIndex ||
    entry.historyKey !== historyKey ||
    entry.hydrated !== hydrated
  ) {
    const next = enter();
    // A replace that did not carry the entry's key (keepStatementBranchKey)
    // still holds the same entry: TanStack assigns a new key on replace even
    // though the pathname and stack index stay the same. A missing or NaN
    // index tells nothing, as other entries have it too, so a new key there is another entry,
    // and Back or Forward reads its own choices instead of overwriting them.
    // So is an entry without a key left before its made key arrived: its
    // choices are already stored under that key, for Forward to read.
    const sameEntry =
      entry.storageKey &&
      entry.pathname === pathname &&
      (entry.storageKey === next.storageKey ||
        (sameIndex && Number.isFinite(index)));
    setEntry(sameEntry ? { ...next, tables: entry.tables } : next);
  }

  useLayoutEffect(() => {
    if (!entry.storageKey || Object.keys(entry.tables).length === 0) return;
    try {
      sessionStorage.setItem(entry.storageKey, JSON.stringify(entry.tables));
    } catch {
      // Tabs without session storage still keep choices while the page lives.
    }
  }, [entry]);

  const setBranch: StatementBranchState["setBranch"] = (
    table,
    account,
    open,
  ) => {
    setEntry((previous) => ({
      ...previous,
      tables: {
        ...previous.tables,
        [table]: { ...previous.tables[table], [account]: open },
      },
    }));
  };

  return (
    <StatementBranchContext.Provider
      value={{ tables: entry.tables, setBranch }}
    >
      {children}
    </StatementBranchContext.Provider>
  );
}
