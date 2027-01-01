import type { ApolloClient } from "@apollo/client";
import {
  GetLedgerJournalDocument,
  type GetLedgerJournalQuery,
} from "@/graphql/definitions";
import {
  DirectiveType,
  type JournalDirectiveType,
} from "@/common/types/journal";

/**
 * One page never exceeds what the journal API answers: it refuses any
 * `limit` over 1000 (w6/007). A longer window is read page by page until
 * `total` is covered, so a statement over a busy account is still checked in
 * full (w5/1146).
 */
const JOURNAL_PAGE_LIMIT = 1000;

/** The pause after the last key in Source Account. */
const TYPING_MS = 300;

/** How long a user waits for the check at most (w31-routine/782). */
const WAIT_MS = 8_000;

/** A page that takes longer than that is asked for again by the next try. A
 * shorter time would start a slow connection's page over and over. */
const STALLED_MS = 30_000;

type JournalPage = Pick<
  GetLedgerJournalQuery["getLedgerJournal"],
  "total" | "data"
>;

/** What is known of an account's entries over some days. */
export interface BookedEntries {
  /** Newest first, so the days that were not read yet are the oldest. */
  entries: readonly JournalDirectiveType[];
  /** Every entry of those days. */
  whole: boolean;
  /** A page failed, or the user has waited long enough. When `whole`, that is
   * about reading them again. */
  missed: boolean;
}

export const NOTHING_READ: BookedEntries = {
  entries: [],
  whole: false,
  missed: false,
};

/**
 * Reads the transactions on `account` over `time` from `start` on, and tells
 * of them after each page. It reads them again when the page's queries are, as
 * after a write: the last whole answer then stands until the next one is whole,
 * and when that fails, so that no mark on a row comes and goes meanwhile.
 */
export function bookedEntriesReader(
  client: ApolloClient,
  {
    ledgerId,
    account,
    time,
  }: { ledgerId: string; account: string; time: string },
) {
  const page = (offset: number) => ({
    query: GetLedgerJournalDocument,
    variables: {
      ledgerId,
      query: {
        account,
        time,
        directiveTypes: [DirectiveType.TRANSACTION],
        offset,
        limit: JOURNAL_PAGE_LIMIT,
      },
    },
    fetchPolicy: "network-only" as const,
    // Another try must not wait for the answer that the first one never got.
    context: { queryDeduplication: false },
  });

  let booked = NOTHING_READ;
  /** What this reading has so far, and how many entries there are. */
  let entries: JournalDirectiveType[] = [];
  let total = 0;
  /** An answer to an earlier reading is dropped. */
  let reading = 0;
  /** When the page on its way was asked for, or null when none is. */
  let askedAt: number | null = null;
  /** Set from `start` until it is stopped. */
  let show: ((booked: BookedEntries) => void) | undefined;
  const waiting = new Set<() => void>();

  const tell = (next: BookedEntries) => {
    booked = next;
    show?.(booked);
  };
  const settle = () => {
    askedAt = null;
    for (const end of waiting) end();
  };
  const fail = () => {
    tell({ ...booked, missed: true });
    settle();
  };
  const add = (answer?: JournalPage) => {
    if (!answer) throw new Error("Missing journal page");
    entries = [
      ...entries,
      ...(answer.data as unknown as JournalDirectiveType[]),
    ];
    total = answer.total;
    const whole = entries.length >= total;
    if (!whole && answer.data.length === 0)
      throw new Error("The journal ended early");
    if (whole || (!booked.whole && entries.length >= booked.entries.length))
      tell({ entries, whole, missed: booked.missed && !whole });
  };
  const readOlder = async () => {
    const mine = ++reading;
    try {
      while (entries.length < total) {
        askedAt = Date.now();
        const { data } = await client.query(page(entries.length));
        if (mine !== reading) return;
        add(data?.getLedgerJournal);
      }
      settle();
    } catch {
      if (mine === reading) fail();
    }
  };

  let subscription: { unsubscribe: () => void } | undefined;
  /** Watched, so that whatever reads the queries on screen again, as after a
   * write, reads this one too. */
  const readNewest = () => {
    askedAt = Date.now();
    subscription?.unsubscribe();
    subscription = client
      .watchQuery(page(0))
      .subscribe(({ data, loading, error }) => {
        reading += 1;
        if (loading) {
          askedAt = Date.now();
          return;
        }
        // It comes with the last answer, which is not one to this reading.
        if (error) {
          fail();
          return;
        }
        entries = [];
        try {
          add(data?.getLedgerJournal as JournalPage | undefined);
        } catch {
          fail();
          return;
        }
        void readOlder();
      });
  };

  return {
    /** Begins after a pause for typing. Returns what ends it. */
    start: (onRead: (booked: BookedEntries) => void) => {
      show = onRead;
      askedAt = Date.now();
      const typing = setTimeout(readNewest, TYPING_MS);
      return () => {
        show = undefined;
        reading += 1;
        clearTimeout(typing);
        subscription?.unsubscribe();
        settle();
      };
    },
    /**
     * Waits until the reading has ended, but no longer than `WAIT_MS`, and
     * answers with what is known then. One that failed goes on from its last
     * page; one that takes longer goes on by itself. `again` reads all of it
     * once more, since an import that got no answer may have been booked.
     */
    finish: (again = false) =>
      new Promise<BookedEntries>((resolve) => {
        if (!show || (booked.whole && !again)) {
          resolve(booked);
          return;
        }
        const end = () => {
          clearTimeout(limit);
          waiting.delete(end);
          resolve(booked);
        };
        const limit = setTimeout(() => {
          tell({ ...booked, missed: true });
          end();
        }, WAIT_MS);
        waiting.add(end);
        if (askedAt !== null && Date.now() - askedAt < STALLED_MS) return;
        if (entries.length > 0 && !again) void readOlder();
        else readNewest();
      }),
  };
}
