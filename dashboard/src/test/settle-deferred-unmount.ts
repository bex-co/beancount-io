/** sonner's own `TIME_BEFORE_UNMOUNT`, which it does not export. */
const TOAST_REMOVAL_MS = 200;
let toasterShown = false;

/** sonner itself, noting that a file shows its `Toaster`. */
export function noteToaster(sonner: typeof import("sonner")) {
  return {
    ...sonner,
    // Read by each render of a component that shows it.
    get Toaster() {
      toasterShown = true;
      return sonner.Toaster;
    },
  };
}

/**
 * Lets the timers Radix and sonner leave behind when they unmount fire before
 * the test environment is torn down.
 *
 * `FocusScope` (every Dialog, Popover, Select and Dropdown) returns focus in a
 * `setTimeout(..., 0)` queued by its unmount cleanup. React Testing Library
 * unmounts in the last test's `afterEach`, so a file that ends with one open
 * still has that timer pending when Vitest tears jsdom down. Teardown puts
 * Node's own `CustomEvent` back in place of jsdom's, and the late timer then
 * dispatches it on a jsdom element:
 *
 *   TypeError: Failed to execute 'dispatchEvent' on 'EventTarget':
 *   parameter 1 is not of type 'Event'.
 *
 * That is an unhandled error, so `vitest run` exits 1 although every test
 * passed, and only when the timer loses the race, which is why it came and went.
 * A timer queued after Radix's fires after it, so one turn of the event loop is
 * enough.
 *
 * sonner takes a closed toast out of its list 200 ms later, from a timer that
 * unmounting does not clear. React then reads `window`, and the run fails with
 * "window is not defined" (w31-routine/744). Only a file that showed a real
 * `Toaster` waits for that. Node fires timers of one length in the order they
 * were queued, so waiting as long as sonner does is enough on a busy machine
 * too.
 */
export function settleDeferredUnmount(): Promise<void> {
  return new Promise((resolve) =>
    setTimeout(resolve, toasterShown ? TOAST_REMOVAL_MS : 0),
  );
}
