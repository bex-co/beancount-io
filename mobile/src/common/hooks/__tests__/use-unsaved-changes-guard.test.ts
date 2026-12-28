import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w21/150: the unsaved-changes guards listened for `beforeRemove`, which the
 * native stack does not consult for iOS's swipe-back, so the screen slid away
 * before the alert appeared. Runs the real hook with its dependencies stubbed.
 */
let prevented: boolean | null = null;
let onPrevent: ((options: { data: { action: unknown } }) => void) | null = null;
const dispatched: unknown[] = [];
const alerts: { title: string; buttons: any[] }[] = [];
// The hook's effect, run at once: the stand-in for React mounting it.
let unregister: (() => void) | undefined;
// What `useIsHere` answers when Discard is tapped: whether the screen is
// still mounted and the one shown.
let here = true;

const hookExports: Record<string, any> = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "use-unsaved-changes-guard.ts"),
      "utf8",
    ),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText,
  {
    exports: hookExports,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react: {
          useEffect: (effect: () => (() => void) | undefined) => {
            unregister?.();
            unregister = effect();
          },
        },
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        "@/common/unsaved-edits-guard": require("../../unsaved-edits-guard"),
        "react-native": {
          Alert: {
            alert: (title: string, _message: string, buttons: any[]) =>
              alerts.push({ title, buttons }),
          },
        },
        "expo-router": {
          useNavigation: () => ({
            dispatch: (action: unknown) => dispatched.push(action),
          }),
        },
        "expo-router/react-navigation": {
          usePreventRemove: (prevent: boolean, callback: typeof onPrevent) => {
            prevented = prevent;
            onPrevent = callback;
          },
        },
        "@/common/hooks/use-translations": {
          useTranslations: () => ({ t: (key: string) => key }),
        },
        "@/common/hooks/use-is-here": { useIsHere: () => () => here },
      };
      if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
      return modules[id];
    },
  },
);
const { useUnsavedChangesGuard } = hookExports;

const action = { type: "GO_BACK" };

beforeEach(() => {
  prevented = null;
  onPrevent = null;
  dispatched.length = 0;
  alerts.length = 0;
  unregister?.();
  unregister = undefined;
  here = true;
});

describe("useUnsavedChangesGuard", () => {
  it("prevents removal, swipe-back included, only while there are edits", () => {
    useUnsavedChangesGuard(true);
    expect(prevented).toBe(true);
    useUnsavedChangesGuard(false);
    expect(prevented).toBe(false);
  });

  it("asks first: Cancel stays, Discard leaves", () => {
    useUnsavedChangesGuard(true);
    onPrevent!({ data: { action } });
    expect(alerts.map((alert) => alert.title)).toEqual([
      "ledgerEditorUnsavedTitle",
    ]);
    expect(dispatched).toEqual([]);
    const [cancel, discard] = alerts[0].buttons;
    expect(cancel.style).toBe("cancel");
    discard.onPress();
    expect(dispatched).toEqual([action]);
  });

  // w23-routine/399: a save that lands while the alert is open closes the
  // screen itself; the held Back then popped the screen it returned to.
  it("does nothing on Discard once the screen is gone or no longer shown", () => {
    useUnsavedChangesGuard(true);
    onPrevent!({ data: { action } });
    here = false;
    alerts[0].buttons.find((b) => b.style === "destructive").onPress();
    expect(dispatched).toEqual([]);
  });

  it("lets a screen leaving after a save go without asking", () => {
    useUnsavedChangesGuard(true, { current: true });
    onPrevent!({ data: { action } });
    expect(alerts).toEqual([]);
    expect(dispatched).toEqual([action]);
  });

  // w23-routine/401: the write lands whatever the answer, so "Discard your
  // changes?" offered a choice the app could not honour.
  it("holds Back while a write is on its way: no alert, nothing dispatched", () => {
    useUnsavedChangesGuard(true, { current: false }, true);
    expect(prevented).toBe(true);
    onPrevent!({ data: { action } });
    expect(alerts).toEqual([]);
    expect(dispatched).toEqual([]);
  });

  it("holds Back while a write is on its way even with nothing unsaved", () => {
    useUnsavedChangesGuard(false, undefined, true);
    expect(prevented).toBe(true);
    onPrevent!({ data: { action } });
    expect(alerts).toEqual([]);
    expect(dispatched).toEqual([]);
  });

  it("still lets the save's own exit through while its write is marked", () => {
    useUnsavedChangesGuard(true, { current: true }, true);
    onPrevent!({ data: { action } });
    expect(alerts).toEqual([]);
    expect(dispatched).toEqual([action]);
  });

  it("asks again once the write has settled and the edits are still there", () => {
    useUnsavedChangesGuard(true, { current: false }, true);
    useUnsavedChangesGuard(true, { current: false }, false);
    onPrevent!({ data: { action } });
    expect(alerts.map((alert) => alert.title)).toEqual([
      "ledgerEditorUnsavedTitle",
    ]);
  });

  it("is what every guarded screen uses, with no beforeRemove listener left", () => {
    const screens = path.join(__dirname, "..", "..", "..", "screens");
    for (const [file, call] of [
      [
        "ledger-file-editor-screen/index.tsx",
        "useUnsavedChangesGuard(hasUnsavedChanges, undefined, saving || restoring);",
      ],
      [
        "edit-transaction-screen/edit-transaction-screen.tsx",
        "useUnsavedChangesGuard(hasUnsavedChanges, savedOutRef, saving);",
      ],
      [
        "multi-postings-transaction/multi-postings-transaction-screen.tsx",
        "useUnsavedChangesGuard(hasUnsavedChanges, savedOutRef, saving);",
      ],
    ]) {
      const source = fs.readFileSync(path.join(screens, file), "utf8");
      expect(source.includes(call)).toBe(true);
      expect(source.includes('addListener("beforeRemove"')).toBe(false);
    }
    // Edit Transaction's flag spans its save, as its single-flight ref does.
    const edit = fs
      .readFileSync(
        path.join(
          screens,
          "edit-transaction-screen/edit-transaction-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(edit.includes("saveInFlightRef.current=true;setSaving(true);")).toBe(
      true,
    );
    expect(
      edit.includes(
        "}finally{saveInFlightRef.current=false;setSaving(false);}",
      ),
    ).toBe(true);
  });
});

// w21/580: an app link to another ledger switched the ledger under a dirty New
// Transaction, which only the file editor had registered with the guard the
// link asks first.
describe("useUnsavedChangesGuard and app links", () => {
  const {
    confirmDiscardUnsavedEdits,
    navigateDiscardingUnsavedEdits,
    // eslint-disable-next-line @typescript-eslint/no-require-imports
  } = require("../../unsaved-edits-guard");

  it("lets a link through when nothing is unsaved", async () => {
    useUnsavedChangesGuard(false);
    expect(await confirmDiscardUnsavedEdits()).toBe(true);
    expect(alerts).toEqual([]);
  });

  it("asks before a link switches ledgers under a dirty screen: Cancel stays", async () => {
    useUnsavedChangesGuard(true);
    const answer = confirmDiscardUnsavedEdits();
    expect(alerts.map((alert) => alert.title)).toEqual([
      "ledgerEditorUnsavedTitle",
    ]);
    alerts[0].buttons.find((b) => b.style === "cancel").onPress();
    expect(await answer).toBe(false);
    expect(dispatched).toEqual([]);
  });

  it("goes on when the user discards", async () => {
    useUnsavedChangesGuard(true);
    const answer = confirmDiscardUnsavedEdits();
    alerts[0].buttons.find((b) => b.style === "destructive").onPress();
    expect(await answer).toBe(true);
  });

  it("does not ask of a screen that is leaving after a save", async () => {
    useUnsavedChangesGuard(true, { current: true });
    expect(await confirmDiscardUnsavedEdits()).toBe(true);
    expect(alerts).toEqual([]);
  });

  // w23-routine/401: the screen the link would replace is waiting for its
  // write, so the ledger must not switch under it.
  it("refuses a link without asking while a write is on its way", async () => {
    useUnsavedChangesGuard(true, { current: false }, true);
    // The check runs as the link asks: an alert would be up by now.
    const answer = confirmDiscardUnsavedEdits();
    expect(alerts).toEqual([]);
    expect(await answer).toBe(false);
  });

  it("refuses it too when the write is all there is", async () => {
    useUnsavedChangesGuard(false, undefined, true);
    const answer = confirmDiscardUnsavedEdits();
    expect(alerts).toEqual([]);
    expect(await answer).toBe(false);
  });

  // w23-routine/446: an incoming link asks first and then navigates itself,
  // so Discard on its alert is the only answer the user gives.
  it("lets the link's own navigation through after Discard, without a second alert", async () => {
    useUnsavedChangesGuard(true);
    const answer = confirmDiscardUnsavedEdits();
    alerts[0].buttons.find((b) => b.style === "destructive").onPress();
    expect(await answer).toBe(true);
    await navigateDiscardingUnsavedEdits(async () => {
      onPrevent!({ data: { action } });
    });
    expect(alerts.length).toBe(1);
    expect(dispatched).toEqual([action]);
  });

  it("asks on Back again once the link's navigation is over", async () => {
    useUnsavedChangesGuard(true);
    await navigateDiscardingUnsavedEdits(async () => undefined);
    onPrevent!({ data: { action } });
    expect(alerts.map((alert) => alert.title)).toEqual([
      "ledgerEditorUnsavedTitle",
    ]);
    expect(dispatched).toEqual([]);
  });
});
