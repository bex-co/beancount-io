import { useCallback, useEffect, useRef } from "react";

/** The last question before leaving a page or a step: whether the user does. */
let lastQuestion: Promise<boolean> | undefined;

/** A page asks before it is left. Call the result with the answer. */
export function openLeaveQuestion() {
  let answer!: (leaves: boolean) => void;
  lastQuestion = new Promise((resolve) => {
    answer = resolve;
  });
  return answer;
}

/**
 * For work that goes on to a request which spends something, as the upload of
 * a file that AI reads next (w31-routine/737). Call it when the work begins,
 * and call what it returns before that request: it waits for the answer while
 * the page asks whether to leave, and then says whether the user is still
 * there. It cannot take back a request that was sent.
 */
export function useStaysOnPage() {
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  return useCallback(() => {
    const before = lastQuestion;
    return async () => {
      // After "Leave page" this page is still mounted until the next is there.
      const leaves = lastQuestion !== before && (await lastQuestion);
      return mounted.current && !leaves;
    };
  }, []);
}
