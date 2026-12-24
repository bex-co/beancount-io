/**
 * w23-routine/489: when an Overwrite or a Recreate finished, the screen put its
 * own copy of the text back into the editor. That copy is the last draft, sent
 * 400 ms after the last key, so whatever was typed since was dropped without a
 * word, and Save went off as if it were saved.
 *
 * Runs the real screen and the real editor component, each on just enough of
 * React for its hooks. Between them, as in the app, everything crosses a bridge
 * as JSON and arrives later. The clock is the test's own, so a key can be typed
 * at an exact moment before a save ends. The runner has no page: the editor's
 * view is a stand-in around CodeMirror's real `EditorState`.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import * as cmState from "@codemirror/state";
import * as cmView from "@codemirror/view";
import { undo } from "@codemirror/commands";
import {
  decodeLedgerFileContent,
  encodeLedgerFileContent,
} from "../../../common/ledger-file-content";
import { DRAFT_DEBOUNCE_MS } from "../../../components/code-editor/editor-recovery";

/** One way across the bridge between the app and the editor's page. */
const BRIDGE_MS = 5;
const SRC = path.join(__dirname, "..", "..", "..");

// ─── A clock the test moves ──────────────────────────────────────────────────

let now = 0;
let timers: { at: number; id: number; run: () => void }[] = [];
let lastTimer = 0;
const setTimer = (run: () => void, ms = 0) => {
  timers.push({ at: now + ms, id: ++lastTimer, run });
  return lastTimer;
};
const clearTimer = (id: number) => {
  timers = timers.filter((timer) => timer.id !== id);
};
const settle = () => new Promise((resolve) => setImmediate(resolve));
async function pass(ms: number) {
  const end = now + ms;
  for (;;) {
    await settle();
    const [next] = timers
      .filter((timer) => timer.at <= end)
      .sort((a, b) => a.at - b.at || a.id - b.id);
    if (!next) break;
    now = next.at;
    clearTimer(next.id);
    next.run();
  }
  now = end;
}

// ─── Just enough of React ────────────────────────────────────────────────────

type Effect = { deps?: unknown[]; cleanup?: void | (() => void) };
type Root = {
  slots: any[];
  cursor: number;
  effects: (() => void)[];
  /** Renders once the current message is done, as React batches updates. */
  render: () => void;
};
let root: Root;
const sameDeps = (a?: unknown[], b?: unknown[]) =>
  !!a && !!b && a.length === b.length && a.every((dep, i) => dep === b[i]);
const memo = (make: () => unknown, deps?: unknown[]) => {
  const i = root.cursor++;
  if (!sameDeps(root.slots[i]?.deps, deps)) {
    root.slots[i] = { deps, value: make() };
  }
  return root.slots[i].value;
};
const react = {
  Fragment: "Fragment",
  createElement: (type: unknown, props: any, ...children: unknown[]) => ({
    type,
    props: props ?? {},
    children: children.flat(),
  }),
  useCallback: (fn: unknown, deps: unknown[]) => memo(() => fn, deps),
  useMemo: memo,
  useRef: (current: unknown) => (root.slots[root.cursor++] ??= { current }),
  useState: (initial: unknown) => {
    const owner = root;
    const slot = (owner.slots[owner.cursor++] ??= { value: initial });
    slot.set ??= (next: unknown) => {
      const value =
        typeof next === "function" ? (next as any)(slot.value) : next;
      if (Object.is(value, slot.value)) return;
      slot.value = value;
      owner.render();
    };
    return [slot.value, slot.set];
  },
  useEffect: (run: () => void | (() => void), deps?: unknown[]) => {
    const { slots, effects } = root;
    const slot: Effect = (slots[root.cursor++] ??= {});
    if (sameDeps(slot.deps, deps)) return;
    slot.deps = deps;
    effects.push(() => {
      slot.cleanup?.();
      slot.cleanup = run();
    });
  },
};

function mount(render: () => void): Root {
  let queued = false;
  const mounted: Root = {
    slots: [],
    cursor: 0,
    effects: [],
    render() {
      if (queued) return;
      queued = true;
      void Promise.resolve().then(() => {
        queued = false;
        root = mounted;
        mounted.cursor = 0;
        mounted.effects = [];
        render();
        mounted.effects.forEach((effect) => effect());
      });
    },
  };
  mounted.render();
  return mounted;
}

// ─── The two modules ─────────────────────────────────────────────────────────

const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

function load(
  file: string,
  modules: Record<string, unknown>,
  other: (id: string) => unknown,
): any {
  const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.React,
    },
  });
  const exports: any = {};
  new Function(
    "exports",
    "require",
    "React",
    "setTimeout",
    "clearTimeout",
    outputText,
  )(
    exports,
    (id: string) => (id in modules ? modules[id] : other(id)),
    react,
    setTimer,
    clearTimer,
  );
  return exports;
}

/** `EditorView` without a page: the real state, dispatches and listeners. */
class PageView {
  state: cmState.EditorState;
  scrollDOM = { style: {}, scrollTop: 0, clientHeight: 600 };
  constructor({ state }: { state: cmState.EditorState }) {
    this.state = state;
    page.view = this;
  }
  // Bound: CodeMirror's commands take it off the view.
  dispatch = (spec: cmState.Transaction | cmState.TransactionSpec) => {
    const startState = this.state;
    const transaction =
      spec instanceof cmState.Transaction ? spec : startState.update(spec);
    this.state = transaction.state;
    const { docChanged, state } = transaction;
    const update: any = {
      view: this,
      startState,
      state,
      docChanged,
      transactions: [transaction],
    };
    state
      .facet(cmView.EditorView.updateListener)
      .forEach((listener) => listener(update));
  };
  setState(state: cmState.EditorState) {
    this.state = state;
  }
  scrollSnapshot = () => cmView.EditorView.scrollIntoView(0);
  requestMeasure() {}
  focus() {}
  destroy() {}
}
Object.setPrototypeOf(PageView, cmView.EditorView);

const { default: CodeEditor } = load(
  path.join(SRC, "components/code-editor/code-editor.tsx"),
  {
    react,
    "expo/dom": {
      useDOMImperativeHandle: (ref: any, make: () => unknown) =>
        react.useEffect(() => {
          ref.current = make();
        }, []),
    },
    "@codemirror/view": { ...cmView, EditorView: PageView },
  },
  (id) =>
    require(
      id.startsWith("./") ? path.join(SRC, "components/code-editor", id) : id,
    ),
);

let server: { text: string; sha: string; writes: string[]; gone: boolean };
let reply: (failure?: Error) => void;
let alerts: { text: string; onPress?: () => void }[][];
let saveOff: boolean;
let unsaved: boolean;
let insert: (text: string) => void;

const file = () => ({
  getLedgerFile: {
    content: encodeLedgerFileContent(server.text),
    encoding: "base64",
    sha: server.sha,
    size: server.text.length,
  },
});
const refused = (code: string) =>
  Object.assign(new Error(code), {
    graphQLErrors: [{ message: code, extensions: { code } }],
  });
/** Writes at once; the answer, or a failure, waits for `reply()`. */
const write = async (content: string, field: string) => {
  server.text = decodeLedgerFileContent(content, "base64");
  server.sha += "+";
  server.gone = false;
  server.writes.push(server.text);
  const { sha } = server;
  const failure = await new Promise<Error | undefined>((resolve) => {
    reply = resolve;
  });
  if (failure) throw failure;
  return { data: { [field]: { sha } } };
};
let opened: ReturnType<typeof file>;
const refetch = async () => ({ data: file() });
const same = { t: (key: string) => key };
const router = { setParams: () => undefined };
const client = {};
const real = (id: string) =>
  /^@\/(components\/code-editor\/|common\/ledger-(conflict|file-content)$|common\/graphql-error-codes$)/.test(
    id,
  )
    ? require(path.join(SRC, id.slice(2)))
    : id === "./remote-read"
      ? require("../remote-read")
      : stub;

const { LedgerFileEditorScreen } = load(
  path.join(__dirname, "..", "index.tsx"),
  {
    react,
    "react-native": {
      Alert: {
        alert: (_title: string, _message: string, buttons: any[]) =>
          alerts.push(buttons),
      },
      Platform: { OS: "ios" },
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "expo-router": {
      Stack: { Screen: "Stack.Screen" },
      useFocusEffect: () => undefined,
      useNavigation: () => router,
      useRouter: () => router,
    },
    "@apollo/client": { useApolloClient: () => client },
    "@/common/graphql-error-codes": require("../../../common/graphql-error-codes"),
    "@/common/hooks/use-translations": { useTranslations: () => same },
    "@/common/hooks/use-route-params": {
      useRouteParams: () => ({ path: "main.bean" }),
    },
    "@/common/route-ledger": { bindRouteLedger: () => ({ status: "bound" }) },
    "@/components/ledger-guard": { useLedgerGuard: () => "alice/books" },
    "@/common/guest/guest-context": { useGuest: () => null },
    "@/common/hooks/use-ledger-access": {
      useLedgerAccess: () => ({ canWrite: true, unknownAccess: null }),
    },
    "@/common/hooks/use-ledger-errors": {
      useLedgerErrors: () => ({ errors: [], loaded: true }),
    },
    "@/common/hooks/use-unsaved-changes-guard": {
      useUnsavedChangesGuard: (dirty: boolean) => (unsaved = dirty),
    },
    "@/common/new-ledger-error": { firstNewLedgerError: () => null },
    "@/common/ledger-refusal": {
      isAuthTeardownError: () => false,
      ledgerWriteFailureMessage: () => null,
    },
    "@/screens/plan-screen/use-plan-offer": {
      usePlanOffer: () => ({ offerLedgerLimit: async () => false }),
    },
    "@/components/keyboard-accessory-bar": {
      KEYBOARD_ACCESSORY_BAR_HEIGHT: 44,
      KeyboardAccessoryBar: "KeyboardAccessoryBar",
    },
    "@/components/keyboard-accessory-bar/use-keyboard-height": {
      useKeyboardHeight: () => 300,
    },
    "@/components/keyboard-accessory-bar/utils": {
      getKeyboardOverlap: () => 300,
    },
    "@/common/theme": {
      fonts: {},
      relaxLineHeights: (styles: unknown) => styles,
      useTheme: () => ({ colorTheme: { editor: { dark: false } } }),
    },
    "@/components/code-editor/code-editor": {
      __esModule: true,
      default: "CodeEditor",
    },
    "@/common/ledger-file-types": { isBeancountFile: () => true },
    "@/generated-graphql/graphql": {
      useGetLedgerFileQuery: () => ({ data: opened, loading: false, refetch }),
      useUpdateLedgerFileMutation: () => [
        async ({ variables: { sha, content } }: any) => {
          if (server.gone) throw refused("NOT_FOUND");
          if (sha !== server.sha) throw refused("CONFLICT");
          return write(content, "updateLedgerFile");
        },
        { loading: false },
      ],
      useCreateLedgerFileMutation: () => [
        async ({ variables }: any) =>
          write(variables.content, "createLedgerFile"),
      ],
    },
    "./select-editor-state": require("../select-editor-state"),
    "./utils": {
      editorPathLine: () => null,
      fileBannerErrors: () => [],
      readOnlyNoticeColors: () => ({}),
    },
  },
  real,
);

// ─── The bridge, as Expo's DOM components cross it ───────────────────────────

let page: { view: any; restart: (downMs: number) => void };

/** The editor's page: its first props, then each later set as it arrives. */
function bridge(first: any, latest: () => any) {
  let alive = 0;
  const action =
    (name: string, id: number) =>
    (...args: unknown[]) =>
      new Promise((resolve) => {
        const sent = JSON.stringify(args);
        setTimer(async () => {
          if (id !== alive) return;
          const answer = await latest()[name](...JSON.parse(sent));
          setTimer(() => id === alive && resolve(answer), BRIDGE_MS);
        }, BRIDGE_MS);
      });
  const onPage = (props: any, id: number, handle: unknown) => ({
    ...JSON.parse(JSON.stringify(props)),
    ref: handle,
    ...Object.fromEntries(
      Object.keys(props)
        .filter((name) => typeof props[name] === "function")
        .map((name) => [name, action(name, id)]),
    ),
  });
  let receive: (props: any) => void;
  let handle: any;
  const boot = () => {
    const id = ++alive;
    handle = { current: null };
    let props = onPage(first, id, handle);
    const pageRoot = mount(() => {
      // Its container element, which the effects look for.
      CodeEditor(props).props.ref.current = {};
    });
    receive = (next) => {
      if (id !== alive) return;
      props = onPage(next, id, handle);
      pageRoot.render();
    };
  };
  boot();
  return {
    send(props: any) {
      const to = receive;
      setTimer(() => to(props), BRIDGE_MS);
    },
    requestSave: () => setTimer(() => handle.current.requestSave(), BRIDGE_MS),
    restart(downMs: number) {
      alive += 1;
      setTimer(boot, downMs);
    },
  };
}

const nodes = (tree: any, type: string): any[] =>
  !tree || typeof tree !== "object"
    ? []
    : [
        ...(tree.type === type ? [tree] : []),
        ...(tree.children ?? []).flatMap((child: any) => nodes(child, type)),
      ];

const FIRST = `2026-08-20 * "Whole Foods"
  Assets:Cash  -62.10 USD
  Expenses:Food
`;
let save: () => void;

async function open() {
  now = 0;
  timers = [];
  alerts = [];
  server = { text: FIRST, sha: "a", writes: [], gone: false };
  opened = file();
  page = { view: null, restart: () => undefined };
  (globalThis as any).document ??= {
    documentElement: { style: {} },
    body: { style: {} },
  };
  let webView: ReturnType<typeof bridge> | undefined;
  let props: any;
  mount(() => {
    const session = LedgerFileEditorScreen();
    const tree = session.type(session.props);
    const [editor] = nodes(tree, "CodeEditor");
    // The first render is the load.
    if (!editor) return;
    props = editor.props;
    props.ref.current = { requestSave: () => webView?.requestSave() };
    if (!webView) {
      webView = bridge(props, () => props);
      page.restart = webView.restart;
    } else {
      webView.send(props);
    }
    const button = nodes(tree, "Stack.Screen")[0].props.options.headerRight();
    saveOff = button.type !== "TouchableOpacity" || button.props.disabled;
    save = button.props.onPress;
    insert = nodes(tree, "KeyboardAccessoryBar")[0].props.onInsert;
  });
  await pass(50);
  expect(text()).toBe(FIRST);
  cursorAfter("");
}

const text = (): string => page.view.state.doc.toString();
const withTyped = (typed: string) => FIRST.replace(" USD", ` USD${typed}`);
const endOf = (typed: string) => FIRST.indexOf(" USD") + 4 + typed.length;
const cursorAfter = (typed: string) =>
  page.view.dispatch({ selection: { anchor: endOf(typed) } });
function type(keys: string) {
  for (const key of keys) {
    page.view.dispatch({
      ...page.view.state.replaceSelection(key),
      userEvent: "input.type",
    });
  }
}
function erase(count: number) {
  const { head } = page.view.state.selection.main;
  page.view.dispatch({
    changes: { from: head - count, to: head },
    userEvent: "delete.backward",
  });
}
const press = (label: string) =>
  alerts[alerts.length - 1]
    .find((button) => button.text === label)
    ?.onPress?.();

/** Save, "File Changed", Overwrite twice; the write's answer is on its way. */
async function overwrite() {
  server.text += "; agent\n";
  server.sha += "!";
  save();
  await pass(4 * BRIDGE_MS);
  press("ledgerEditorOverwrite");
  press("ledgerEditorOverwrite");
  await pass(0);
}
/** Save, "File Deleted", Recreate; the write's answer is on its way. */
async function recreate() {
  server.gone = true;
  save();
  await pass(4 * BRIDGE_MS);
  press("ledgerEditorRecreate");
  await pass(0);
}

const RESTORES = [
  ["Overwrite", overwrite],
  ["Recreate", recreate],
] as const;

describe("text typed around the end of an Overwrite or a Recreate", () => {
  for (const [name, start] of RESTORES) {
    it(`stays, unsaved, however soon before the ${name} finishes it was typed`, async () => {
      for (const gap of [0, 1, BRIDGE_MS, 100, DRAFT_DEBOUNCE_MS - 1, 450]) {
        await open();
        type(" ;A");
        await pass(500);
        await start();
        type("bc");
        await pass(gap);
        reply();
        await pass(1000);
        expect(`${gap} ms: ${text()}`).toBe(`${gap} ms: ${withTyped(" ;Abc")}`);
        expect(unsaved && !saveOff).toBe(true);
        // Only the text the user chose to save was written.
        expect(server.writes).toEqual([withTyped(" ;A")]);
        // And the next Save sends what is on screen.
        save();
        await pass(4 * BRIDGE_MS);
        reply();
        await pass(100);
        expect(server.text).toBe(withTyped(" ;Abc"));
        expect(!unsaved && saveOff).toBe(true);
      }
    });
  }

  it("stays when typing goes on across the end, with the cursor after it", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    // Never a pause long enough for a draft.
    for (const key of "bcdefghijklmnopqrstuvwxyz") {
      type(key);
      await pass(60);
      if (key === "m") reply();
    }
    await pass(1000);
    const typed = " ;Abcdefghijklmnopqrstuvwxyz";
    expect(text()).toBe(withTyped(typed));
    expect(page.view.state.selection.main.head).toBe(endOf(typed));
    expect(unsaved).toBe(true);
    expect(server.writes.length).toBe(1);
  });

  it("stays when it comes from the insert bar", async () => {
    for (const gap of [0, 1, BRIDGE_MS, 2 * BRIDGE_MS, 100]) {
      await open();
      type(" ;A");
      await pass(500);
      await overwrite();
      insert("#tag");
      await pass(gap);
      reply();
      await pass(1000);
      expect(text()).toBe(withTyped(" ;A#tag"));
      expect(unsaved).toBe(true);
    }
  });

  // w21/707: typed after Save read the text and before "File Changed".
  it("stays when it was typed while the save that met the conflict ran", async () => {
    await open();
    type(" ;A");
    await pass(500);
    server.sha += "!";
    save();
    await pass(BRIDGE_MS + 1);
    expect(alerts.length).toBe(0);
    type("bc");
    await pass(4 * BRIDGE_MS);
    press("ledgerEditorOverwrite");
    press("ledgerEditorOverwrite");
    await pass(0);
    reply();
    await pass(1000);
    expect(text()).toBe(withTyped(" ;Abc"));
    expect(unsaved).toBe(true);
    expect(server.writes).toEqual([withTyped(" ;A")]);
  });

  it("stays, with all of the edit unsaved, when the Overwrite fails", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    type("bc");
    reply(new Error("offline"));
    await pass(1000);
    expect(text()).toBe(withTyped(" ;Abc"));
    erase(2);
    await pass(500);
    expect(unsaved && !saveOff).toBe(true);
  });

  it("stays when the web view restarted while the Overwrite ran", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    type("b");
    await pass(500);
    page.restart(100);
    await pass(300);
    expect(text()).toBe(withTyped(" ;Ab"));
    cursorAfter(" ;Ab");
    type("c");
    reply();
    await pass(1000);
    expect(text()).toBe(withTyped(" ;Abc"));
    expect(unsaved).toBe(true);
  });
});

describe("what counts as unsaved after an Overwrite or a Recreate", () => {
  for (const [name, start] of RESTORES) {
    it(`is nothing after the ${name} when nothing was typed, or it was deleted again`, async () => {
      await open();
      type(" ;A");
      await pass(500);
      await start();
      type("b");
      erase(1);
      reply();
      await pass(50);
      expect(text()).toBe(withTyped(" ;A"));
      expect(!unsaved && saveOff).toBe(true);
    });

    // w21/522: compared with the text first loaded, this read as no change.
    it(`is the edit undone, also while the ${name} runs`, async () => {
      for (const undoFirst of [true, false]) {
        await open();
        type(" ;A");
        await pass(500);
        await start();
        if (undoFirst) undo(page.view);
        reply();
        await pass(50);
        if (!undoFirst) undo(page.view);
        await pass(500);
        expect(text()).toBe(FIRST);
        expect(unsaved && !saveOff).toBe(true);
      }
    });
  }

  it("follows a later Save, and the web view through a restart", async () => {
    await open();
    type(" ;A");
    await pass(500);
    await overwrite();
    reply();
    await pass(50);
    type("b");
    await pass(500);
    save();
    await pass(4 * BRIDGE_MS);
    reply();
    await pass(50);
    expect(unsaved).toBe(false);
    page.restart(100);
    await pass(300);
    expect(text()).toBe(withTyped(" ;Ab"));
    expect(unsaved).toBe(false);
    cursorAfter(" ;Ab");
    erase(1);
    await pass(50);
    expect(unsaved).toBe(true);
    type("b");
    await pass(50);
    expect(unsaved).toBe(false);
  });

  it("is measured again when the same text is saved a second time", async () => {
    await open();
    type("1");
    await pass(500);
    await overwrite();
    reply();
    await pass(500);
    type("2");
    await pass(500);
    save();
    await pass(4 * BRIDGE_MS);
    reply();
    await pass(50);
    erase(1);
    await pass(500);
    await overwrite();
    reply();
    await pass(50);
    expect(server.text).toBe(withTyped("1"));
    expect(unsaved).toBe(false);
    // The text of the Save in between, which the server no longer has.
    type("2");
    await pass(50);
    expect(unsaved).toBe(true);
  });
});
