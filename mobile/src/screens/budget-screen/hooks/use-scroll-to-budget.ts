import { useCallback, useEffect, useRef } from "react";
import type { FlatList } from "react-native";
import {
  SCROLL_RETRY_DELAY_MS,
  initialScrollRetryState,
  scrollRetryAfterFailure,
} from "@/screens/account-picker-screen/scroll-to-selected";

type ScrollFailure = {
  index: number;
  averageItemLength: number;
  highestMeasuredFrameIndex: number;
};

/**
 * Brings the card a Home row asked for to the top of the Budget list, once per
 * arrival (w23-routine/373). A later range change or refresh leaves the list
 * where the user has it, and a drag of theirs cancels a scroll still pending.
 *
 * The list renders three cards at first, so a card further down is not
 * measured yet and `scrollToIndex` fails; it lands near the card by the average
 * card height and tries again, under the account picker's bounded retry policy.
 *
 * @param index - The card's index in the list, or -1 when there is none.
 * @param settled - True once the list holds every budget, so a missing card
 *   means the budget is gone rather than not loaded yet.
 */
export function useScrollToBudget<T>(index: number, settled: boolean) {
  const listRef = useRef<FlatList<T>>(null);
  const done = useRef(false);
  const target = useRef(-1);
  const retryState = useRef(initialScrollRetryState);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set synchronously by `onScrollToIndexFailed` during `scrollToIndex`. */
  const failed = useRef(false);

  const finish = useCallback(() => {
    done.current = true;
    target.current = -1;
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
  }, []);

  const scrollToTarget = useCallback(() => {
    const list = listRef.current;
    if (target.current < 0 || !list) {
      return;
    }
    failed.current = false;
    list.scrollToIndex({
      index: target.current,
      viewPosition: 0,
      animated: false,
    });
    if (!failed.current) {
      finish();
    }
  }, [finish]);

  const onScrollToIndexFailed = useCallback(
    (info: ScrollFailure) => {
      failed.current = true;
      if (target.current < 0) {
        return;
      }
      // Near the card, so the list renders and measures the cards around it.
      listRef.current?.scrollToOffset({
        offset: info.index * info.averageItemLength,
        animated: false,
      });
      const { retry, state } = scrollRetryAfterFailure(
        retryState.current,
        info,
      );
      retryState.current = state;
      if (!retry) {
        finish();
        return;
      }
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null;
        scrollToTarget();
      }, SCROLL_RETRY_DELAY_MS);
    },
    [finish, scrollToTarget],
  );

  useEffect(() => {
    if (done.current || target.current >= 0) {
      return;
    }
    if (index < 0) {
      if (settled) {
        finish();
      }
      return;
    }
    target.current = index;
    scrollToTarget();
  }, [index, settled, finish, scrollToTarget]);

  // Nothing may fire for a screen that is gone.
  useEffect(() => finish, [finish]);

  return {
    listRef,
    onScrollToIndexFailed,
    // The user taking over beats any pending scroll of ours.
    onScrollBeginDrag: finish,
  };
}
