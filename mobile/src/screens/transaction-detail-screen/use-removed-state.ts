import { useEffect, useState } from "react";
import { useNavigation, type NativeStackNavigationProp } from "expo-router";
import type { ParamListBase } from "expo-router/react-navigation";
import { showRemovedState } from "./selectors/select-entry-gone";

/**
 * Whether a push or a pop is still bringing this screen on: from the native
 * stack's `transitionStart` for an appearing screen until a `transitionEnd`.
 * A swipe back that is cancelled ends as a closing transition, which clears it.
 */
function useAppearing(): boolean {
  const navigation = useNavigation<NativeStackNavigationProp<ParamListBase>>();
  const [appearing, setAppearing] = useState(false);
  useEffect(() => {
    const offStart = navigation.addListener("transitionStart", (e) =>
      setAppearing(!e.data.closing),
    );
    const offEnd = navigation.addListener("transitionEnd", () =>
      setAppearing(false),
    );
    return () => {
      offStart();
      offEnd();
    };
  }, [navigation]);
  return appearing;
}

/**
 * Whether the removed state replaces the entry now, held while this screen is
 * appearing (see `showRemovedState`, w23-routine/340).
 */
export function useRemovedState(removed: boolean, hasBody: boolean): boolean {
  const appearing = useAppearing();
  const [shown, setShown] = useState(false);
  const show = showRemovedState(removed, { shown, appearing, hasBody });
  useEffect(() => {
    setShown(show);
  }, [show]);
  return show;
}
