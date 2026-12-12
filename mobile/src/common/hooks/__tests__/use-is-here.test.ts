import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w21/194: a save or delete that finished after the user left still navigated,
 * and expo-router's global `back()`/`dismiss(2)` closed whatever screen was on
 * top. Runs the real hooks with React and the navigation stubbed.
 */
let focused = true;
let cleanup: (() => void) | undefined;
let focusListeners: (() => void)[] = [];
let backs = 0;
const navigation = {
  isFocused: () => focused,
  addListener: (event: string, listener: () => void) => {
    if (event !== "focus") throw new Error(`Unexpected event ${event}`);
    focusListeners.push(listener);
    return () => {
      focusListeners = focusListeners.filter((l) => l !== listener);
    };
  },
};
/** The screen becomes the one shown again, as React Navigation reports it. */
const showAgain = () => {
  focused = true;
  for (const listener of [...focusListeners]) listener();
};
const hookExports: Record<string, any> = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(path.join(__dirname, "..", "use-is-here.ts"), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText,
  {
    exports: hookExports,
    require: (id: string) => {
      if (id === "react")
        return {
          useRef: (initial: unknown) => ({ current: initial }),
          useEffect: (effect: () => (() => void) | void) => {
            cleanup = effect() ?? undefined;
          },
          useCallback: (fn: unknown) => fn,
        };
      if (id === "expo-router")
        return {
          useNavigation: () => navigation,
          useRouter: () => ({
            back: () => {
              backs += 1;
            },
          }),
        };
      throw new Error(`Unexpected dependency ${id}`);
    },
  },
);
const { useIsHere, useBackWhenHere } = hookExports;

beforeEach(() => {
  focused = true;
  cleanup = undefined;
  focusListeners = [];
  backs = 0;
});

describe("useIsHere", () => {
  it("is true while the screen is focused", () => {
    const isHere = useIsHere();
    expect(isHere()).toBe(true);
  });

  it("is false once another screen is on top", () => {
    const isHere = useIsHere();
    focused = false;
    expect(isHere()).toBe(false);
    focused = true;
    expect(isHere()).toBe(true);
  });

  it("is false once the screen is gone", () => {
    const isHere = useIsHere();
    cleanup?.();
    expect(isHere()).toBe(false);
  });
});

// w23-routine/367: Open Account's `router.back()` is only queued when it hands
// the picker the new account, so the picker is not yet the screen shown.
describe("useBackWhenHere", () => {
  it("goes back at once from the screen shown", () => {
    const backWhenHere = useBackWhenHere();
    backWhenHere();
    expect(backs).toBe(1);
    expect(focusListeners.length).toBe(0);
  });

  it("goes back once the screen on top has closed and this one is shown", () => {
    const backWhenHere = useBackWhenHere();
    focused = false;
    backWhenHere();
    expect(backs).toBe(0);
    showAgain();
    expect(backs).toBe(1);
    expect(focusListeners.length).toBe(0);
    // A later visit is the user's own, not a leftover wait.
    focused = false;
    showAgain();
    expect(backs).toBe(1);
  });

  it("waits only once however often it is asked", () => {
    const backWhenHere = useBackWhenHere();
    focused = false;
    backWhenHere();
    backWhenHere();
    expect(focusListeners.length).toBe(1);
    showAgain();
    expect(backs).toBe(1);
  });

  // w21/905: the user left the picker while Open Account was saving.
  it("never goes back from a screen that is gone", () => {
    const backWhenHere = useBackWhenHere();
    focused = false;
    cleanup?.();
    backWhenHere();
    showAgain();
    expect(backs).toBe(0);
    expect(focusListeners.length).toBe(0);
  });

  it("drops a wait when the screen goes before it is shown again", () => {
    const backWhenHere = useBackWhenHere();
    focused = false;
    backWhenHere();
    cleanup?.();
    expect(focusListeners.length).toBe(0);
    showAgain();
    expect(backs).toBe(0);
  });
});

describe("post-write navigation checks it", () => {
  const src = path.join(__dirname, "..", "..", "..");
  const read = (relative: string) =>
    fs.readFileSync(path.join(src, relative), "utf8");

  it("is how the shared write sequence goes back", () => {
    const hook = read("common/hooks/use-ledger-write.ts");
    expect(hook.includes("if (isHere()) router.back();")).toBe(true);
  });

  it("gates each screen's own navigation", () => {
    expect(
      read(
        "screens/multi-postings-transaction/multi-postings-transaction-screen.tsx",
      ).includes("if (!isHere()) return;"),
    ).toBe(true);
    const edit = read(
      "screens/edit-transaction-screen/edit-transaction-screen.tsx",
    );
    expect(edit.includes("const here = isHere();")).toBe(true);
    expect(edit.includes('if (here && exit.kind === "detail")')).toBe(true);
    expect(edit.includes("} else if (here) {")).toBe(true);
    expect(
      read("screens/add-budget-screen/add-budget-screen.tsx").includes(
        "if (!isHere()) {",
      ),
    ).toBe(true);
    expect(
      read("screens/open-account-screen/open-account-screen.tsx").includes(
        "if (isHere()) {",
      ),
    ).toBe(true);
    expect(
      read("screens/profile/profile-screen.tsx").includes(
        "if (!isHere()) return;",
      ),
    ).toBe(true);
  });
});
