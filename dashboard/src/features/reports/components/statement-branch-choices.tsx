import { useLayoutEffect, useState, type ReactNode } from "react";
import { useHydrated, useLocation } from "@tanstack/react-router";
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
  const hydrated = useHydrated();
  const index = history.__TSR_index;
  const key = history.statementBranchKey ?? history.__TSR_key;
  const storageKey =
    hydrated && key
      ? `beancount.statementBranches.${encodeURIComponent(pathname)}.${key}`
      : undefined;
  const [entry, setEntry] = useState(() => ({
    pathname,
    index,
    storageKey,
    tables: readTables(storageKey),
  }));

  if (
    entry.pathname !== pathname ||
    entry.index !== index ||
    entry.storageKey !== storageKey
  ) {
    // URL view changes replace the same entry. TanStack assigns a new key
    // on replace even though the pathname and stack index stay the same.
    const replacesEntry =
      entry.storageKey && entry.pathname === pathname && entry.index === index;
    setEntry({
      pathname,
      index,
      storageKey,
      tables: replacesEntry ? entry.tables : readTables(storageKey),
    });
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
