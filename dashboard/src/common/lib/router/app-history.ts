import {
  createBrowserHistory,
  type BlockerFn,
  type RouterHistory,
} from "@tanstack/react-router";
import { sheetClosedByBack } from "./sheet-back";

let history: RouterHistory;
/** Where the app sends the browser itself. The router is not told of it. */
let ownStep:
  | { to: number; arrival: Promise<void>; arrive: () => void }
  | undefined;

/** The entry that the router shows. The browser can be at another one. */
const shownEntry = () => history.location.state.__TSR_index;
/** An entry without a number is a part of the page, opened by a plain link. */
const entryOf = (state: { __TSR_index?: number } | null) =>
  state?.__TSR_index ?? shownEntry() + 1;

function goTo(to: number): Promise<void> {
  if (ownStep?.to === to) return ownStep.arrival;
  const by = to - entryOf(window.history.state);
  // `go(0)` would load the page again.
  if (by === 0) return Promise.resolve();
  let arrive!: () => void;
  const arrival = new Promise<void>((resolve) => {
    arrive = resolve;
  });
  ownStep = { to, arrival, arrive };
  window.history.go(by);
  return arrival;
}

/** Whether the browser is where `goTo` sent it. */
function isArrival(entry: number) {
  const step = ownStep;
  // When Back was pressed again meanwhile, the browser is elsewhere now, and
  // the step may have been dropped. What holds the page sends it once more.
  ownStep = undefined;
  if (step?.to !== entry) return false;
  step.arrive();
  return true;
}

function onPopState(event: PopStateEvent) {
  const entry = entryOf(event.state);
  if (!isArrival(entry)) {
    const sheet = sheetClosedByBack(shownEntry() - entry);
    if (!sheet) return;
    void goTo(shownEntry());
    sheet.close();
  }
  event.stopImmediatePropagation();
}

/**
 * Lets a guard of typed text hold Back and Forward. The browser has already
 * left the page when it reports them, so it is sent back at once, and the
 * address names the page on screen also while the question is open. Only an
 * answer to leave takes the step again.
 */
async function holdStep(asks: BlockerFn, step: Parameters<BlockerFn>[0]) {
  if (step.action === "PUSH" || step.action === "REPLACE") return asks(step);
  const to = entryOf(window.history.state);
  // Still the page on screen, as after a change of its language.
  if (to === shownEntry()) return false;
  const held: Promise<boolean> = Promise.resolve(asks(step));
  // A guard with nothing to hold says so before the next task.
  const later = new Promise<true>((resolve) => setTimeout(resolve, 0, true));
  if (!(await Promise.race([held, later]))) return false;

  void goTo(shownEntry());
  // The router is left without an answer. Told that the step is refused, it
  // would undo it a second time, and always by one entry forward.
  if (await held) return new Promise<never>(() => {});
  await goTo(shownEntry());
  await goTo(to);
  return false;
}

/**
 * The router's history in the browser. Whatever blocks it, as every guard of
 * typed text does, goes through `holdStep` (w31-routine/747), and an open sheet
 * takes Back before the page does (w31-routine/731).
 */
export function createAppHistory() {
  if (typeof window === "undefined") return undefined;
  // Before the router's own listener: Chromium runs those of the window in the
  // order they were added, also the ones that ask for capture.
  window.addEventListener("popstate", onPopState);
  history = createBrowserHistory();
  const block = history.block;
  history.block = ({ blockerFn, ...blocker }) =>
    block({ ...blocker, blockerFn: (step) => holdStep(blockerFn, step) });
  return history;
}
