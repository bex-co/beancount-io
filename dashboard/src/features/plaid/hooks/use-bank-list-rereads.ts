import { useEffect } from "react";
import type { useQuery } from "@apollo/client/react";
import {
  GetPlaidItemsDocument,
  type GetPlaidItemsQuery,
  type GetPlaidItemsQueryVariables,
} from "@/graphql/definitions";

const MINUTE = 60_000;
/** How long a card goes on saying "Failed" before it is asked about again. The
 * server repeats a sync 2, 4, 8 and 16 minutes after it failed
 * (w31-routine/752), so the last of these reads comes after its last try. */
const WAITS_AFTER_FAILED_SYNC = [3, 6, 12, 24].map((wait) => wait * MINUTE);

/**
 * Asks for the banks again while a page that shows them stays open: when the
 * reader returns to the tab, at most once a minute, and with `syncFailed` a few
 * times with growing waits. Never in a hidden tab (w31-routine/757).
 *
 * The reader has not asked for these reads, so they lock nothing, and one that
 * fails leaves the page as it is, without a toast. A read of the page's own,
 * such as the one after a bank action, is newer: it ends them, and an answer
 * that is still under way is dropped.
 */
export function useBankListRereads(
  {
    client,
    observable,
    loading,
  }: Pick<
    useQuery.Result<GetPlaidItemsQuery, GetPlaidItemsQueryVariables>,
    "client" | "observable" | "loading"
  >,
  ledgerId: string,
  syncFailed: boolean,
) {
  useEffect(() => {
    if (loading) return;
    let newest = 0;
    let readAt = Date.now();
    let repeats = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const read = async () => {
      const turn = ++newest;
      readAt = Date.now();
      const list = { query: GetPlaidItemsDocument, variables: { ledgerId } };
      const { data } = await client
        .query({
          ...list,
          fetchPolicy: "no-cache",
          // The read after a bank action must not share this answer.
          context: { queryDeduplication: false },
        })
        .catch(() => ({ data: undefined }));
      if (turn !== newest) return;
      if (data) {
        client.writeQuery({ ...list, data });
        // Also when the list is the same, so that an error of the page's own
        // read before it goes away with its toast.
        void observable.reobserve({ fetchPolicy: "cache-first" });
      }
      repeatLater();
    };
    const repeatLater = () => {
      clearTimeout(timer);
      if (!syncFailed || document.hidden) return;
      const wait = WAITS_AFTER_FAILED_SYNC[repeats];
      if (wait === undefined) return;
      timer = setTimeout(() => {
        repeats++;
        void read();
      }, wait);
    };
    const onVisibilityChange = () => {
      clearTimeout(timer);
      if (document.hidden) return;
      if (Date.now() - readAt < MINUTE) return repeatLater();
      repeats = 0;
      void read();
    };

    repeatLater();
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      newest++;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [client, observable, loading, ledgerId, syncFailed]);
}
