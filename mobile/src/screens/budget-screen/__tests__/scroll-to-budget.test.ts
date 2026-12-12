/**
 * w23-routine/374: a Home budget row for a card the Budget list had not
 * rendered yet opened Budget short of that card. Two causes:
 *
 * - Without item layouts the list's content ends at the furthest card it has
 *   measured, so when the retried `scrollToIndex` reached a card that was
 *   itself that furthest card, iOS stopped the scroll at the content's end, and
 *   nothing scrolled again once the card after it rendered (about 205 pt short).
 * - On a first open the cards above it were still loading their actuals when
 *   the scroll landed; each then grew by its progress row and pushed the card
 *   down (about 126 pt on the simulator).
 *
 * These tests run the real `useScrollToBudget` against a list that keeps
 * VirtualizedList's rules: `scrollToIndex` fails for an unmeasured card, every
 * scroll is clamped to the measured content, and a card that grows moves the
 * cards below it without moving the scroll offset.
 */
import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as scrollToSelected from "../../account-picker-screen/scroll-to-selected";
import * as budgetFocus from "../budget-focus";

// The note's fixture on the iPhone 17e at `large`: seven 437 pt cards in a
// 673 pt list.
const CARD = 437;
const PAD_TOP = 16;
const PAD_BOTTOM = 32;
const VISIBLE = 673;
const COUNT = 7;
const RETRY = scrollToSelected.SCROLL_RETRY_DELAY_MS;
const FRAME = 16;

type Failure = {
  index: number;
  averageItemLength: number;
  highestMeasuredFrameIndex: number;
};
type Hook = {
  listRef: { current: unknown };
  onScrollToIndexFailed: (info: Failure) => void;
  onCardLayout: (index: number) => void;
  release: () => void;
};
type Props = { index: number; itemCount: number; settled: boolean };

class FakeTimers {
  private now = 0;
  private next = 1;
  private queue = new Map<number, { at: number; fn: () => void }>();
  set = (fn: () => void, ms: number) => {
    const id = this.next++;
    this.queue.set(id, { at: this.now + ms, fn });
    return id;
  };
  clear = (id: number) => {
    this.queue.delete(id);
  };
  frame = (fn: () => void) => this.set(fn, FRAME);
  get pending() {
    return this.queue.size;
  }
  advance(ms: number) {
    const end = this.now + ms;
    for (;;) {
      const due = [...this.queue.entries()]
        .filter(([, timer]) => timer.at <= end)
        .sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.queue.delete(due[0]);
      this.now = due[1].at;
      due[1].fn();
    }
    this.now = end;
  }
}

// Just enough of React for one hook: slots in call order, effects after the
// render when their deps change, cleanups on unmount.
let slots: any[] = [];
let cursor = 0;
let effects: (() => void)[] = [];
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((dep, i) => dep === b[i]);
const fakeReact = {
  useRef: (initial: unknown) => (slots[cursor++] ??= { current: initial }),
  useCallback: (fn: unknown, deps: unknown[]) => {
    const slot = slots[cursor];
    if (!slot || !sameDeps(slot.deps, deps)) slots[cursor] = { fn, deps };
    return slots[cursor++].fn;
  },
  useEffect: (fn: () => (() => void) | void, deps: unknown[]) => {
    const i = cursor++;
    const slot = slots[i];
    if (slot && sameDeps(slot.deps, deps)) return;
    effects.push(() => {
      slot?.cleanup?.();
      slots[i] = { deps, cleanup: fn() };
    });
  },
};

function loadHook(timers: FakeTimers) {
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "hooks", "use-scroll-to-budget.ts"),
      "utf8",
    ),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  const modules: Record<string, unknown> = {
    react: fakeReact,
    "@/screens/account-picker-screen/scroll-to-selected": scrollToSelected,
    "@/screens/budget-screen/budget-focus": budgetFocus,
  };
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    require: (id: string) => modules[id],
    setTimeout: timers.set,
    clearTimeout: timers.clear,
    requestAnimationFrame: timers.frame,
    cancelAnimationFrame: timers.clear,
  });
  return exports.useScrollToBudget as (
    index: number,
    itemCount: number,
    settled: boolean,
  ) => Hook;
}

/** A FlatList as VirtualizedList treats it when it has no getItemLayout. */
class FakeList {
  heights = Array.from({ length: COUNT }, () => CARD);
  measured = -1;
  offset = 0;
  scrolls = 0;
  constructor(private onFailed: (info: Failure) => void) {}
  top(index: number) {
    return PAD_TOP + this.heights.slice(0, index).reduce((a, b) => a + b, 0);
  }
  private maxOffset() {
    const content = this.top(this.measured + 1) + PAD_BOTTOM;
    return Math.max(0, content - VISIBLE);
  }
  scrollToOffset({ offset }: { offset: number }) {
    this.scrolls += 1;
    this.offset = Math.min(Math.max(0, offset), this.maxOffset());
  }
  scrollToIndex({ index }: { index: number }) {
    if (index > this.measured) {
      this.onFailed({
        index,
        averageItemLength: this.measured < 0 ? 0 : CARD,
        highestMeasuredFrameIndex: this.measured,
      });
      return;
    }
    this.scrollToOffset({ offset: this.top(index) });
  }
}

function openBudget(props: Props) {
  slots = [];
  effects = [];
  const timers = new FakeTimers();
  // Called as the screen would, outside React: the fake runs its slots.
  const runHook = loadHook(timers);
  let hook!: Hook;
  const list = new FakeList((info) => hook.onScrollToIndexFailed(info));
  const render = (next: Props) => {
    cursor = 0;
    hook = runHook(next.index, next.itemCount, next.settled);
    hook.listRef.current = list;
    const run = effects;
    effects = [];
    run.forEach((effect) => effect());
  };
  render(props);
  return {
    list,
    timers,
    hook: () => hook,
    rerender: render,
    /** The list renders and lays out the cards up to `last`. */
    layOut(last: number) {
      for (let i = list.measured + 1; i <= last; i += 1) {
        list.measured = i;
        hook.onCardLayout(i);
      }
    },
    /** A card's actuals arrive: it grows, and the cards below it move. */
    grow(index: number, by: number) {
      list.heights[index] += by;
      hook.onCardLayout(index);
    },
    unmount() {
      slots.forEach((slot) => slot?.cleanup?.());
    },
  };
}

/** The note's run: card 5 is the furthest measured when the retry lands. */
function openAtRent() {
  const screen = openBudget({ index: 5, itemCount: COUNT, settled: true });
  screen.layOut(5);
  screen.timers.advance(RETRY);
  screen.layOut(6);
  screen.timers.advance(RETRY);
  return screen;
}

describe("opening Budget at a card the list has not rendered yet", () => {
  it("puts the sixth of seven cards at the top, not 205 pt short", () => {
    const screen = openBudget({ index: 5, itemCount: COUNT, settled: true });
    // Nothing is measured on mount: the scroll fails and retries.
    expect(screen.timers.pending).toBe(1);
    // Before the retry the window has grown to cards 0-5, so card 5 is the
    // furthest measured, and the content ends with it.
    screen.layOut(5);
    screen.timers.advance(RETRY);
    expect(screen.list.top(5) - screen.list.offset).toBe(204);
    // That scroll is not taken as landed: it is issued again once card 6
    // has rendered below it.
    expect(screen.timers.pending).toBe(1);
    screen.layOut(6);
    screen.timers.advance(RETRY);
    expect(screen.list.offset).toBe(screen.list.top(5));
    expect(screen.timers.pending).toBe(0);
  });

  it("keeps it at the top while the cards above it finish loading", () => {
    const screen = openAtRent();
    // Each card above grows by its progress row when its actuals arrive.
    for (const index of [0, 1, 2, 3, 4]) screen.grow(index, 26);
    expect(screen.list.top(5) - screen.list.offset).toBe(130);
    screen.timers.advance(FRAME);
    expect(screen.list.offset).toBe(screen.list.top(5));
    expect(screen.timers.pending).toBe(0);
  });

  it("does not scroll for the card itself or the ones below it growing", () => {
    const screen = openAtRent();
    const scrolls = screen.list.scrolls;
    screen.grow(5, 120);
    screen.grow(6, 40);
    screen.timers.advance(5000);
    expect(screen.list.scrolls).toBe(scrolls);
  });

  it("leaves the list to the user once they take over", () => {
    const screen = openAtRent();
    // A drag, a status-bar tap and a range change all call `release`.
    screen.hook().release();
    const { offset, scrolls } = screen.list;
    screen.grow(2, 26);
    screen.timers.advance(5000);
    expect(screen.list.scrolls).toBe(scrolls);
    expect(screen.list.offset).toBe(offset);
  });

  it("stops a pending scroll for a drag, and for a screen that is gone", () => {
    const dragged = openBudget({ index: 5, itemCount: COUNT, settled: true });
    dragged.layOut(5);
    dragged.timers.advance(RETRY);
    const scrolls = dragged.list.scrolls;
    dragged.hook().release();
    dragged.layOut(6);
    dragged.timers.advance(5000);
    expect(dragged.list.scrolls).toBe(scrolls);

    const closed = openBudget({ index: 5, itemCount: COUNT, settled: true });
    closed.unmount();
    expect(closed.timers.pending).toBe(0);
  });

  it("scrolls once per arrival, following its budget if a reload moves it", () => {
    const screen = openAtRent();
    const scrolls = screen.list.scrolls;
    // A reload drops a budget before it: the same card is now index 4.
    screen.rerender({ index: 4, itemCount: COUNT - 1, settled: false });
    screen.rerender({ index: 4, itemCount: COUNT - 1, settled: true });
    screen.timers.advance(5000);
    expect(screen.list.scrolls).toBe(scrolls);
    screen.grow(1, 26);
    screen.timers.advance(FRAME);
    expect(screen.list.offset).toBe(screen.list.top(4));
  });

  it("still puts a card that is not the furthest measured at the top at once", () => {
    const screen = openBudget({ index: 3, itemCount: COUNT, settled: true });
    screen.layOut(5);
    screen.timers.advance(RETRY);
    expect(screen.list.offset).toBe(screen.list.top(3));
    expect(screen.timers.pending).toBe(0);
  });

  it("rests the last card at the list's end, fully in view", () => {
    const screen = openBudget({ index: 6, itemCount: COUNT, settled: true });
    screen.layOut(5);
    // Card 6 is still unmeasured: jump near it, which renders it.
    screen.timers.advance(RETRY);
    screen.layOut(6);
    screen.timers.advance(RETRY);
    const { offset } = screen.list;
    expect(offset <= screen.list.top(6)).toBe(true);
    expect(screen.list.top(6) + CARD <= offset + VISIBLE).toBe(true);
    expect(screen.timers.pending).toBe(0);
  });

  it("gives up within the retry budget when no card after it ever lays out", () => {
    const screen = openBudget({ index: 5, itemCount: COUNT, settled: true });
    screen.layOut(5);
    screen.timers.advance(10_000);
    expect(screen.timers.pending).toBe(0);
    expect(screen.list.scrolls <= scrollToSelected.SCROLL_RETRY_LIMIT + 1).toBe(
      true,
    );
  });

  it("never scrolls a list opened without a budget (See all)", () => {
    const screen = openBudget({ index: -1, itemCount: COUNT, settled: true });
    screen.layOut(6);
    screen.grow(0, 26);
    screen.timers.advance(5000);
    expect(screen.list.scrolls).toBe(0);
    expect(screen.list.offset).toBe(0);
  });
});
