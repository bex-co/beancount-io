/**
 * Runs a screen that holds the code editor, and the editor itself, without a
 * device: each on just enough of React for its hooks. Between them, as in the
 * app, everything crosses a bridge as JSON and arrives later. The clock is the
 * test's own, so a key can be typed at an exact moment. The runner has no page:
 * the editor's view is a stand-in around CodeMirror's real `EditorState`.
 *
 * Relative requires: the jest-lite runner has no `@/` alias for value imports.
 */
import fs from "fs";
import path from "path";
import ts from "typescript";
import * as cmState from "@codemirror/state";
import * as cmView from "@codemirror/view";

/** One way across the bridge between the app and the editor's page. */
export const BRIDGE_MS = 5;
export const SRC = path.join(__dirname, "..", "..", "..", "..");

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
export async function pass(ms: number) {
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

/** Starts a test's clock at zero, with nothing left over from the last one. */
export function reset() {
  now = 0;
  timers = [];
  page.view = null;
  (globalThis as any).document ??= {
    documentElement: { style: {} },
    body: { style: {} },
  };
}

// ─── Just enough of React ────────────────────────────────────────────────────

type Effect = { deps?: unknown[]; cleanup?: void | (() => void) };
type Root = {
  slots: any[];
  cursor: number;
  effects: (() => void)[];
  /** Renders once the current message is done, as React batches updates. */
  render: () => void;
  unmount: () => void;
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
export const react = {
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

export function mount(render: () => void): Root {
  let queued = false;
  let gone = false;
  const mounted: Root = {
    slots: [],
    cursor: 0,
    effects: [],
    render() {
      if (queued) return;
      queued = true;
      void Promise.resolve().then(() => {
        queued = false;
        if (gone) return;
        root = mounted;
        mounted.cursor = 0;
        mounted.effects = [];
        render();
        mounted.effects.forEach((effect) => effect());
      });
    },
    unmount() {
      gone = true;
      mounted.slots.forEach((slot) => slot?.cleanup?.());
    },
  };
  mounted.render();
  return mounted;
}

// ─── The app's own modules ──────────────────────────────────────────────────

/** Answers an import a test does not name: callable, every property itself. */
export const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

/** Runs a module from its source, on this React and this clock. */
export function load(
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
  // Not `exports`: compiled, this module reads its own exports by that name.
  const loaded: any = {};
  new Function(
    "exports",
    "require",
    "React",
    "setTimeout",
    "clearTimeout",
    outputText,
  )(
    loaded,
    (id: string) => (id in modules ? modules[id] : other(id)),
    react,
    setTimer,
    clearTimer,
  );
  return loaded;
}

/** The editor's page, as the test sees it. */
export const page = {
  view: null as any,
  /** iOS ends the page's process; it starts again after `downMs`. */
  restart: (_downMs: number): void => undefined,
};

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

/** `useEditorLock`, whose time limits run on this clock. */
const settleWithin = load(path.join(SRC, "common/settle-within.ts"), {}, stub);
export const editorLockModules = {
  "@/common/settle-within": settleWithin,
  "@/components/code-editor/use-editor-lock": load(
    path.join(SRC, "components/code-editor/use-editor-lock.ts"),
    { react, "@/common/settle-within": settleWithin },
    stub,
  ),
};

// ─── The bridge, as Expo's DOM components cross it ───────────────────────────

/** The editor's page: its first props, then each later set as it arrives. */
export function bridge(first: any, latest: () => any) {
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
  page.restart = (downMs) => {
    alive += 1;
    setTimer(boot, downMs);
  };
  return {
    send(props: any) {
      const to = receive;
      setTimer(() => to(props), BRIDGE_MS);
    },
    requestSave: () => setTimer(() => handle.current.requestSave(), BRIDGE_MS),
  };
}

/** The elements of one type in what a component returned. */
export const nodes = (tree: any, type: string): any[] =>
  !tree || typeof tree !== "object"
    ? []
    : [
        ...(tree.type === type ? [tree] : []),
        ...(tree.children ?? []).flatMap((child: any) => nodes(child, type)),
      ];

/** Typed at the cursor. A locked or read-only editor drops keys, as CodeMirror does. */
export function type(keys: string) {
  for (const key of keys) {
    if (page.view.state.readOnly) return;
    page.view.dispatch({
      ...page.view.state.replaceSelection(key),
      userEvent: "input.type",
    });
  }
}
