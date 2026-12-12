import { useCallback, useEffect, useRef } from "react";
import { useNavigation, useRouter } from "expo-router";

/**
 * Whether the screen that called this is still the one the user is on, read
 * at the moment it is asked. Post-write navigation used to run when the write
 * landed, wherever the user had gone meanwhile: expo-router's `router` is
 * global, so `back()` or `dismiss(2)` closed whatever screen was now on top
 * (w21/194). A write that finishes after the user left only needs its toast.
 */
export function useIsHere(): () => boolean {
  const navigation = useNavigation();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return useCallback(
    () => mounted.current && navigation.isFocused(),
    [navigation],
  );
}

/**
 * Goes back from the screen that called this: at once while it is the one
 * shown, else the next time it is shown, and never once it is gone.
 *
 * The wait is for a screen on top that closes itself and then calls back into
 * this one. expo-router's `router.back()` only queues its GO_BACK and
 * dispatches it from an effect, so during that call the closing screen is
 * still the one shown, and a plain `isHere()` check kept the account picker
 * open after Open Account handed it a new account (w23-routine/367). A screen
 * the user has left meanwhile unmounts, which drops the wait (w21/905).
 */
export function useBackWhenHere(): () => void {
  const navigation = useNavigation();
  const router = useRouter();
  const mounted = useRef(true);
  const stopWaiting = useRef<(() => void) | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      stopWaiting.current?.();
      stopWaiting.current = null;
    };
  }, []);
  return useCallback(() => {
    if (!mounted.current) return;
    if (navigation.isFocused()) {
      router.back();
      return;
    }
    if (stopWaiting.current) return;
    stopWaiting.current = navigation.addListener("focus", () => {
      stopWaiting.current?.();
      stopWaiting.current = null;
      router.back();
    });
  }, [navigation, router]);
}
