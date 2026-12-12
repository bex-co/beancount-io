import { useCallback, useEffect, useRef } from "react";
import type { FlatList } from "react-native";
import {
  SCROLL_RETRY_DELAY_MS,
  initialScrollRetryState,
  scrollRetryAfterFailure,
} from "@/screens/account-picker-screen/scroll-to-selected";
import { budgetScrollLanded } from "@/screens/budget-screen/budget-focus";

type ScrollFailure = {
  index: number;
  averageItemLength: number;
  highestMeasuredFrameIndex: number;
};

/**
 * Brings the card a Home row asked for to the top of the Budget list, once per
 * arrival (w23-routine/373), and keeps it there until the user takes over: a
 * drag, a tap on the status bar, or a range change (`release`). A refresh needs
 * a pull, so it leaves the list where the user has it too.
 *
 * The list renders three cards at first, so a card further down is not
 * measured yet and `scrollToIndex` fails; it lands near the card by the average
 * card height and tries again, under the account picker's bounded retry policy.
 *
 * Two things still left the card short of the top (w23-routine/374). The list's
 * content ends at the furthest card it has measured, so a scroll that reaches
 * that card stops at the content's end: it counts only once a card after it is
 * laid out (or it is the last card), and is issued again until then. And the
 * cards above it grow when their actuals arrive after the scroll, which pushes
 * the card down: each new layout of a card above it puts it back at the top.
 *
 * @param index - The card's index in the list, or -1 when there is none.
 * @param itemCount - How many cards the list holds.
 * @param settled - True once the list holds every budget, so a missing card
 *   means the budget is gone rather than not loaded yet.
 */
export function useScrollToBudget<T>(
  index: number,
  itemCount: number,
  settled: boolean,
) {
  const listRef = useRef<FlatList<T>>(null);
  const done = useRef(false);
  const target = useRef(-1);
  /** The list's length when the target was taken. */
  const targetCount = useRef(0);
  const retryState = useRef(initialScrollRetryState);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Set synchronously by `onScrollToIndexFailed` during `scrollToIndex`. */
  const failed = useRef(false);
  /** The furthest card laid out so far, from `onCardLayout`. */
  const highestLaidOut = useRef(-1);
  /** The card reached the top; it is kept there until `release`. */
  const holding = useRef(false);
  const holdFrame = useRef<number | null>(null);

  const release = useCallback(() => {
    done.current = true;
    target.current = -1;
    holding.current = false;
    if (retryTimer.current) {
      clearTimeout(retryTimer.current);
      retryTimer.current = null;
    }
    if (holdFrame.current !== null) {
      cancelAnimationFrame(holdFrame.current);
      holdFrame.current = null;
    }
  }, []);

  /** Re-issue `scroll` after a short wait, while the policy allows it. */
  const retryLater = useCallback(
    (highestMeasuredFrameIndex: number, scroll: () => void) => {
      const { retry, state } = scrollRetryAfterFailure(retryState.current, {
        highestMeasuredFrameIndex,
      });
      retryState.current = state;
      if (!retry) {
        release();
        return;
      }
      retryTimer.current = setTimeout(() => {
        retryTimer.current = null;
        scroll();
      }, SCROLL_RETRY_DELAY_MS);
    },
    [release],
  );

  const scrollToTarget = useCallback(
    function scroll() {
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
      if (failed.current) {
        // `onScrollToIndexFailed` jumped near the card and scheduled a retry.
        return;
      }
      if (
        budgetScrollLanded(
          target.current,
          targetCount.current,
          highestLaidOut.current,
        )
      ) {
        holding.current = true;
        return;
      }
      retryLater(highestLaidOut.current, scroll);
    },
    [retryLater],
  );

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
      retryLater(info.highestMeasuredFrameIndex, scrollToTarget);
    },
    [retryLater, scrollToTarget],
  );

  const onCardLayout = useCallback(
    (cardIndex: number) => {
      highestLaidOut.current = Math.max(highestLaidOut.current, cardIndex);
      // A card above moved this one: back to the top once the list has
      // measured the change, a frame later.
      if (
        holding.current &&
        cardIndex < target.current &&
        holdFrame.current === null
      ) {
        holdFrame.current = requestAnimationFrame(() => {
          holdFrame.current = null;
          scrollToTarget();
        });
      }
    },
    [scrollToTarget],
  );

  useEffect(() => {
    if (done.current) {
      return;
    }
    if (index < 0) {
      if (settled) {
        release();
      }
      return;
    }
    // Once taken, the target follows its budget through a reload that moves
    // it; only the first one scrolls.
    const first = target.current < 0;
    target.current = index;
    targetCount.current = itemCount;
    if (first) {
      scrollToTarget();
    }
  }, [index, itemCount, settled, release, scrollToTarget]);

  // Nothing may fire for a screen that is gone.
  useEffect(() => release, [release]);

  return {
    listRef,
    onScrollToIndexFailed,
    /** Each card's layout, by its index in the list. */
    onCardLayout,
    /** The user taking over beats any scroll of ours, pending or to come. */
    release,
  };
}
