import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/399: Back during "Saving…" raised "Discard your changes?", and a
 * save that landed while it was open closed its form under the alert. Discard
 * then replayed the held Back against whatever was on top: the transaction
 * detail the save had returned to, or nothing over the tabs, which raised an
 * unhandled `GO_BACK`.
 *
 * Runs the real guard and `useIsHere` with React stubbed, on a stack driven by
 * the router and the `beforeRemove` check the app itself ships (expo-router's
 * vendored React Navigation). Each form saves the way the five forms that
 * leave after a save do: mark the draft saved, then `router.back()` if the
 * form is still the screen shown. The write is held until the test answers it,
 * and every step waits for what it needs to see, never for a fixed time.
 */

/* eslint-disable @typescript-eslint/no-require-imports */
const {
  StackRouter,
} = require("expo-router/build/react-navigation/routers/StackRouter");
const {
  shouldPreventRemove,
} = require("expo-router/build/react-navigation/core/useOnPreventRemove");
/* eslint-enable @typescript-eslint/no-require-imports */

type Action = { type: string; source?: string; target?: string } & Record<
  string,
  unknown
>;
type Listener = (event: any) => void;

/** One mounted screen: its navigation and what its hooks left behind. */
interface Screen {
  key: string;
  name: string;
  render: () => void;
  cleanups: (() => void)[];
  listeners: Record<string, Listener[]>;
  // What the latest render passed to `usePreventRemove`.
  preventRemove?: {
    prevent: boolean;
    callback: (options: { data: { action: Action } }) => void;
  };
  navigation: {
    dispatch: (action: Action) => void;
    isFocused: () => boolean;
    addListener: (type: string, listener: Listener) => () => void;
  };
}

const routeNames = ["tabs", "detail", "edit", "new", "picker", "open"];
const routerOptions = { routeNames, routeParamList: {}, routeGetIdList: {} };
const stackRouter = StackRouter({});

/**
 * A native stack as React Navigation runs one: the router computes the next
 * state, `shouldPreventRemove` gives each removed screen's `beforeRemove`
 * listeners their say, and an action no navigator takes is what a dev build
 * reports as "The action 'GO_BACK' was not handled by any navigator".
 */
class Stack {
  state = stackRouter.getInitialState(routerOptions);
  screens = new Map<string, Screen>();
  unhandled: Action[] = [];
  // expo-router's `router.back()` only queues its GO_BACK; it is dispatched
  // from an effect, after the call returns.
  pendingBacks = 0;

  constructor() {
    this.mount(this.state.routes[0]);
  }

  names(): string[] {
    return this.state.routes.map((route: { name: string }) => route.name);
  }

  focused(): Screen {
    return this.screens.get(this.state.routes[this.state.index].key)!;
  }

  push(name: string, render: () => void = () => {}): Screen {
    this.focused().navigation.dispatch({ type: "PUSH", payload: { name } });
    const screen = this.focused();
    screen.render = render;
    this.rerender(screen);
    return screen;
  }

  /** Render `screen` again, its last render's effects cleaned up first. */
  rerender(screen: Screen): void {
    if (!this.screens.has(screen.key)) return;
    for (const cleanup of screen.cleanups.splice(0)) cleanup();
    rendering = screen;
    try {
      screen.render();
    } finally {
      rendering = undefined;
    }
  }

  back(): void {
    this.pendingBacks += 1;
    setTimeout(() => {
      this.pendingBacks -= 1;
      this.focused().navigation.dispatch({ type: "GO_BACK" });
    }, 0);
  }

  apply(action: Action): void {
    const state = this.state;
    let next = stackRouter.getStateForAction(state, action, routerOptions);
    if (next === null && action.target === state.key) next = state;
    if (next === null) {
      this.unhandled.push(action);
      return;
    }
    if (next === state) return;
    const emitter = {
      emit: ({
        type,
        target,
        data,
      }: {
        type: string;
        target: string;
        data: unknown;
      }) => {
        let defaultPrevented = false;
        const event = {
          data,
          preventDefault: () => {
            defaultPrevented = true;
          },
        };
        for (const listener of this.screens.get(target)?.listeners[type] ?? [])
          listener(event);
        return { defaultPrevented };
      },
    };
    if (shouldPreventRemove(emitter, {}, state.routes, next.routes, action))
      return;
    const before = this.focused();
    this.state = next;
    const kept = new Set(
      next.routes.map((route: { key: string }) => route.key),
    );
    for (const [key, screen] of [...this.screens]) {
      if (kept.has(key)) continue;
      this.screens.delete(key);
      for (const cleanup of screen.cleanups) cleanup();
    }
    for (const route of next.routes)
      if (!this.screens.has(route.key)) this.mount(route);
    const after = this.focused();
    if (after !== before)
      for (const listener of [...(after.listeners.focus ?? [])]) listener({});
  }

  private mount(route: { key: string; name: string }): void {
    const screen: Screen = {
      key: route.key,
      name: route.name,
      render: () => {},
      cleanups: [],
      listeners: {},
      navigation: {
        // A screen's `navigation.dispatch` names it as the source.
        dispatch: (action) => this.apply({ source: route.key, ...action }),
        isFocused: () => this.state.routes[this.state.index].key === route.key,
        addListener: (type, listener) => {
          (screen.listeners[type] ??= []).push(listener);
          return () => {
            screen.listeners[type] = screen.listeners[type].filter(
              (l) => l !== listener,
            );
          };
        },
      },
    };
    this.screens.set(route.key, screen);
  }
}

let stack: Stack;
// The screen whose hooks are running: the stand-in for React rendering it.
let rendering: Screen | undefined;
const alerts: { title: string; buttons: any[] }[] = [];

const modules: Record<string, unknown> = {
  react: {
    useRef: (initial: unknown) => ({ current: initial }),
    useCallback: (fn: unknown) => fn,
    useEffect: (effect: () => (() => void) | void) => {
      const cleanup = effect();
      if (cleanup) rendering!.cleanups.push(cleanup);
    },
  },
  "react-native": {
    Alert: {
      alert: (title: string, _message: string, buttons: any[]) =>
        alerts.push({ title, buttons }),
    },
  },
  "expo-router": {
    useNavigation: () => rendering!.navigation,
    useRouter: () => ({ back: () => stack.back() }),
  },
  "expo-router/react-navigation": {
    // As React Navigation's own: prevent, then hand the held action over, with
    // what the latest render passed (its `useLatestCallback`).
    usePreventRemove: (
      prevent: boolean,
      callback: (options: { data: { action: Action } }) => void,
    ) => {
      const screen = rendering!;
      const listening = screen.preventRemove !== undefined;
      screen.preventRemove = { prevent, callback };
      if (listening) return;
      screen.navigation.addListener("beforeRemove", (event) => {
        if (!screen.preventRemove!.prevent) return;
        event.preventDefault();
        screen.preventRemove!.callback({ data: event.data });
      });
    },
  },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t: (key: string) => key }),
  },
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  "@/common/unsaved-edits-guard": require("../../unsaved-edits-guard"),
};
const load = (file: string): Record<string, any> => {
  const exports: Record<string, any> = {};
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "..", file), "utf8"),
      {
        compilerOptions: { module: ts.ModuleKind.CommonJS },
      },
    ).outputText,
    {
      exports,
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
        return modules[id];
      },
    },
  );
  return exports;
};
const isHereExports = load("use-is-here.ts");
modules["@/common/hooks/use-is-here"] = isHereExports;
const { useIsHere, useBackWhenHere } = isHereExports;
const { useUnsavedChangesGuard } = load("use-unsaved-changes-guard.ts");

/** A write the test answers when it chooses: the slow network. */
const heldWrite = () => {
  let answer = () => {};
  let fail = () => {};
  const done = new Promise<void>((resolve, reject) => {
    answer = () => resolve();
    fail = () => reject(new Error("save failed"));
  });
  return { done, answer, fail };
};

/**
 * A form with unsaved changes whose save leaves on its own, as New Transaction,
 * Edit Transaction, Add Budget, Open Account and Profile do.
 */
const openForm = (
  name: string,
  write: Promise<void>,
  afterSave: () => void = () => {},
) => {
  let save = async () => {};
  let saved = false;
  stack.push(name, () => {
    const savedOutRef = { current: false };
    useUnsavedChangesGuard(true, savedOutRef);
    const isHere = useIsHere();
    save = async () => {
      await write;
      savedOutRef.current = true;
      if (isHere()) stack.back();
      afterSave();
      saved = true;
    };
  });
  return { save: () => void save(), saved: () => saved };
};

/**
 * The same form passing its write's in-flight flag, as every form with a write
 * does since w23-routine/401: set from the press until the write settles, and
 * still set when a save leaves, as Edit Transaction's is.
 */
const openWritingForm = (name: string, write: Promise<void>) => {
  const savedOutRef = { current: false };
  let writing = false;
  let done = false;
  let isHere = () => false;
  const screen = stack.push(name, () => {
    useUnsavedChangesGuard(true, savedOutRef, writing);
    isHere = useIsHere();
  });
  const save = async () => {
    writing = true;
    stack.rerender(screen);
    try {
      await write;
      savedOutRef.current = true;
      if (isHere()) {
        stack.back();
        await until(settled, "the save's own Back");
      }
    } catch {
      // A failed save keeps the form and its edits.
    } finally {
      writing = false;
      stack.rerender(screen);
      done = true;
    }
  };
  return { save: () => void save(), done: () => done };
};

/** Waits until `condition` holds, polling; fails after 5 s. */
const until = async (condition: () => boolean, what: string) => {
  const deadline = Date.now() + 5000;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};
const settled = () => stack.pendingBacks === 0;

/** The header Back: the app's `StackBackButton` calls `router.back()`. */
const tapBack = async () => {
  const shown = alerts.length;
  stack.back();
  await until(() => alerts.length > shown || settled(), "Back to be handled");
};
const discard = (alert: { buttons: any[] }) =>
  alert.buttons.find((button) => button.style === "destructive").onPress();

beforeEach(() => {
  stack = new Stack();
  alerts.length = 0;
});

// Unmount what is left, so no dirty form stays registered for app links.
afterEach(() => {
  for (const screen of stack.screens.values())
    for (const cleanup of screen.cleanups) cleanup();
});

describe("a save that lands while Discard your changes? is open", () => {
  it("leaves Edit Transaction's Discard on the detail the save returned to", async () => {
    stack.push("detail");
    const write = heldWrite();
    const form = openForm("edit", write.done);
    form.save();
    await tapBack();
    expect(alerts.map((alert) => alert.title)).toEqual([
      "ledgerEditorUnsavedTitle",
    ]);

    write.answer();
    await until(() => !stack.names().includes("edit"), "the form to close");
    await until(settled, "the save's navigation");
    expect(stack.names()).toEqual(["tabs", "detail"]);

    discard(alerts[0]);
    await until(settled, "Discard's navigation");
    expect(stack.names()).toEqual(["tabs", "detail"]);
    expect(stack.unhandled).toEqual([]);
  });

  it("raises no unhandled GO_BACK for New Transaction opened from Home", async () => {
    const write = heldWrite();
    const form = openForm("new", write.done);
    form.save();
    await tapBack();
    expect(alerts.length).toBe(1);

    write.answer();
    await until(() => stack.names().length === 1, "the form to close");
    await until(settled, "the save's navigation");

    discard(alerts[0]);
    await until(settled, "Discard's navigation");
    expect(stack.names()).toEqual(["tabs"]);
    expect(stack.unhandled).toEqual([]);
  });

  // Traced in code only on the device: Open Account over the account picker
  // over a dirty New Transaction. The picker closes itself once Open Account
  // has gone (w23-routine/367), and a replayed Back would then reach the draft.
  it("keeps Open Account's Discard off the draft behind the picker", async () => {
    stack.push("new", () => useUnsavedChangesGuard(true));
    let backWhenHere = () => {};
    stack.push("picker", () => {
      backWhenHere = useBackWhenHere();
    });
    const write = heldWrite();
    const form = openForm("open", write.done, () => backWhenHere());
    form.save();
    await tapBack();
    expect(alerts.length).toBe(1);

    write.answer();
    await until(
      () => stack.names().join() === "tabs,new",
      "Open Account and the picker to close",
    );
    await until(settled, "the picker's navigation");

    discard(alerts[0]);
    await until(settled, "Discard's navigation");
    expect(stack.names()).toEqual(["tabs", "new"]);
    // No second "Discard your changes?", now for the draft.
    expect(alerts.length).toBe(1);
    expect(stack.unhandled).toEqual([]);
  });

  it("leaves a screen opened over the form alone", async () => {
    stack.push("detail");
    const write = heldWrite();
    const form = openForm("new", write.done);
    form.save();
    await tapBack();
    // Something opens over the form while the alert is up, e.g. a link.
    stack.push("picker");

    discard(alerts[0]);
    await until(settled, "Discard's navigation");
    expect(stack.names()).toEqual(["tabs", "detail", "new", "picker"]);
  });

  // w21/194: Discard first, then the save lands; the user stays where Discard
  // left them.
  it("still leaves at once when Discard comes before the save lands", async () => {
    stack.push("detail");
    const write = heldWrite();
    const form = openForm("edit", write.done);
    form.save();
    await tapBack();

    discard(alerts[0]);
    await until(() => !stack.names().includes("edit"), "the form to close");
    write.answer();
    await until(form.saved, "the save to land");
    await until(settled, "the save's navigation");
    expect(stack.names()).toEqual(["tabs", "detail"]);
    expect(stack.unhandled).toEqual([]);
  });
});

// w23-routine/401: the write lands whatever the user answers, so Back during
// "Saving…" no longer asks "Discard your changes?". It waits instead, as the
// dashboard's dialogs do while their save runs.
describe("Back while the save's write is on its way", () => {
  it("holds Edit Transaction until its save returns to the detail", async () => {
    stack.push("detail");
    const write = heldWrite();
    const form = openWritingForm("edit", write.done);
    form.save();
    await tapBack();
    expect(alerts).toEqual([]);
    expect(stack.names()).toEqual(["tabs", "detail", "edit"]);

    write.answer();
    await until(form.done, "the save to settle");
    await until(settled, "the save's navigation");
    expect(stack.names()).toEqual(["tabs", "detail"]);
    expect(alerts).toEqual([]);
    expect(stack.unhandled).toEqual([]);
  });

  it("holds New Transaction opened from Home until its save closes it", async () => {
    const write = heldWrite();
    const form = openWritingForm("new", write.done);
    form.save();
    await tapBack();
    // A second Back, as an impatient tap would send, is held the same way.
    await tapBack();
    expect(alerts).toEqual([]);
    expect(stack.names()).toEqual(["tabs", "new"]);

    write.answer();
    await until(form.done, "the save to settle");
    await until(settled, "the save's navigation");
    expect(stack.names()).toEqual(["tabs"]);
    expect(alerts).toEqual([]);
    expect(stack.unhandled).toEqual([]);
  });

  it("keeps the form after a failed save, and Back then asks as before", async () => {
    stack.push("detail");
    const write = heldWrite();
    const form = openWritingForm("edit", write.done);
    form.save();
    await tapBack();
    expect(alerts).toEqual([]);

    write.fail();
    await until(form.done, "the save to settle");
    expect(stack.names()).toEqual(["tabs", "detail", "edit"]);

    await tapBack();
    expect(alerts.map((alert) => alert.title)).toEqual([
      "ledgerEditorUnsavedTitle",
    ]);
    discard(alerts[0]);
    await until(settled, "Discard's navigation");
    expect(stack.names()).toEqual(["tabs", "detail"]);
    expect(stack.unhandled).toEqual([]);
  });
});
