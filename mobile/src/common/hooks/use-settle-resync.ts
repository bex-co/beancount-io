import { useEffect, useMemo } from "react";
import { type SharedValue, useSharedValue } from "react-native-reanimated";
import { createSettleResync } from "@/common/settle-resync";

/**
 * Keeps an animated view's resting style from being lost to a JS stall, a
 * Reanimated 4.5.1 bug that 4.5.3 fixes (`common/settle-resync.ts` explains it
 * and says what to delete after the bump).
 *
 * Read `resync.value` in the view's `useAnimatedStyle` worklet, and call
 * `onSettled` on the JS thread each time the view comes to rest: from a
 * finished `withTiming`/`withSpring` callback through `runOnJS`, and right
 * after setting a shared value outright. Each bump of `resync` then runs the
 * worklet again, which sends the same style to the view again.
 *
 * Only a style that returns a `transform` is sent again. Reanimated skips a
 * run whose output is shallow-equal to the last one, and a fresh transform
 * array is never equal, while an output of plain numbers or strings (an
 * opacity, a width, an SVG `strokeDashoffset`) always is. Such a view needs
 * another route (w23-routine/436).
 */
export function useSettleResync(): {
  resync: SharedValue<number>;
  onSettled: () => void;
} {
  const resync = useSharedValue(0);
  const watch = useMemo(
    () =>
      createSettleResync(() => {
        resync.value += 1;
      }),
    [resync],
  );
  useEffect(() => watch.stop, [watch]);
  return { resync, onSettled: watch.settled };
}
