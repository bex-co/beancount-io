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
  page.window.scrollY = 0;
  page.window.listeners.clear();
  Object.assign(page.navigator, { vendor: "", userAgent: "" });
  page.wordEnds = "read";
  (globalThis as any).document ??= {
    documentElement: { style: {} },
    body: { style: {}, append() {} },
    // The one element the editor makes: a field that takes the focus from it.
    createElement: () => ({
      style: {},
      setAttribute() {},
      remove() {},
      focus: () => page.view.loseWord(),
    }),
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
    const slot = (owner.slots[owner.cursor++] ??= {
      value: typeof initial === "function" ? initial() : initial,
    });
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

/** The editor's page, as the test sees it. */
export const page = {
  view: null as any,
  /** A finger comes down on the text. A tap where the cursor is does no more. */
  touch: (): void => undefined,
  /** Given `IPHONE` by a test that composes words. */
  navigator: { vendor: "", userAgent: "" },
  /** What becomes of a composed word that iOS ends: see `PageView.endWord`. */
  wordEnds: "read" as "read" | "dropped" | "doubled" | "never",
  /** iOS ends the page's process; it starts again after `downMs`. */
  restart: (_downMs: number): void => undefined,
  window: {
    scrollY: 0,
    listeners: new Set<() => void>(),
    addEventListener: (type: string, run: () => void) =>
      type === "scroll" && page.window.listeners.add(run),
    removeEventListener: (_type: string, run: () => void) =>
      page.window.listeners.delete(run),
    /** The page itself scrolls, by the editor's doing or by iOS's. */
    scrollTo(_x: number, y: number) {
      if (page.window.scrollY === y) return;
      page.window.scrollY = y;
      page.window.listeners.forEach((run) => run());
    },
  },
};

export const IPHONE = {
  vendor: "Apple Computer, Inc.",
  userAgent: "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15 Mobile/15E148",
};

/**
 * Runs a module from its source, on this React and this clock. `internals` are
 * names the module keeps to itself and the test needs.
 */
export function load(
  file: string,
  modules: Record<string, unknown>,
  other: (id: string) => unknown,
  internals: string[] = [],
): any {
  const source = [
    fs.readFileSync(file, "utf8"),
    ...internals.map((name) => `exports.${name} = ${name};`),
  ].join("\n");
  const { outputText } = ts.transpileModule(source, {
    // A `<T>(` in a .ts file is a type parameter, not a tag.
    fileName: file,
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
    "window",
    "navigator",
    outputText,
  )(
    loaded,
    (id: string) => (id in modules ? modules[id] : other(id)),
    react,
    setTimer,
    clearTimer,
    page.window,
    page.navigator,
  );
  return loaded;
}

const { composedWord } = load(
  path.join(SRC, "components/code-editor/composed-word.ts"),
  {
    "@codemirror/view": cmView,
    "../../common/clean-free-text": require("../../../../common/clean-free-text"),
  },
  stub,
);

const { cursorScrollMargin, scrollIntoView, scrollMargins, styleModule } =
  cmView.EditorView;
const SCROLL_EFFECT = (scrollIntoView(0) as any).type;
const PADDING = 4;
/** How far above and below the screen CodeMirror draws lines. */
const DRAWN = 1000;
/** The editor's full height, which runs on under the keyboard. */
export const EDITOR_HEIGHT = 600;

/**
 * The text as a phone lays it out: rows that wrap where the width ends, at the
 * font size of the state's own theme, and an offset the browser keeps within
 * the file.
 */
class PageLayout {
  rowHeight: number;
  /** Where each row starts in the text. */
  rows: number[] = [];
  private offset = 0;
  constructor(
    state: cmState.EditorState,
    private style: { paddingBottom?: string },
  ) {
    const css = state
      .facet(styleModule)
      .map((module) => module.getRules())
      .join("\n");
    const px = Number(/\.cm-content [^}]*font-size: (\d+)px/.exec(css)?.[1]);
    this.rowHeight = px * 1.6;
    const columns = Math.floor(340 / (px * 0.6));
    for (let n = 1; n <= state.doc.lines; n++) {
      const { from, length } = state.doc.line(n);
      for (let at = 0; at === 0 || at < length; at += columns) {
        this.rows.push(from + at);
      }
    }
  }
  private get end() {
    const text = 2 * PADDING + this.rows.length * this.rowHeight;
    const room = parseFloat(this.style.paddingBottom || "0");
    return Math.max(0, text + room - EDITOR_HEIGHT);
  }
  /** Pulled back to a new end for good, as a browser does. */
  get scrollTop() {
    return (this.offset = Math.min(this.offset, this.end));
  }
  set scrollTop(offset: number) {
    this.offset = Math.max(0, Math.min(offset, this.end));
  }
  /** The top of the row a position is in, on screen. */
  topOf(pos: number) {
    const row = this.rows.findLastIndex((from) => from <= pos);
    return PADDING + row * this.rowHeight - this.scrollTop;
  }
  /** The start of the row at a height on screen. */
  rowAt(y: number) {
    const row = Math.floor((y - PADDING + this.scrollTop) / this.rowHeight);
    return this.rows[Math.max(0, Math.min(row, this.rows.length - 1))];
  }
}

/** `EditorView` without a page: the real state, dispatches and listeners. */
class PageView {
  state: cmState.EditorState;
  layout: PageLayout;
  scrollDOM: any;
  contentDOM = {
    getBoundingClientRect: () => ({ left: 50 }),
    blur: () => {
      this.hasFocus = false;
      this.loseWord();
    },
  };
  hasFocus = true;
  compositionStarted = false;
  private word: any;
  /** Where the word being composed is. */
  private composed = { from: 0, to: 0 };
  /** The timer that reads the finished word out of the page. */
  private unread = 0;
  documentPadding = { top: PADDING, bottom: PADDING };
  constructor({ state }: { state: cmState.EditorState }) {
    this.state = state;
    const layout = () => this.layout;
    this.scrollDOM = {
      style: {},
      clientHeight: EDITOR_HEIGHT,
      getBoundingClientRect: () => ({ top: 0, bottom: EDITOR_HEIGHT }),
      get scrollTop() {
        return layout().scrollTop;
      },
      set scrollTop(offset: number) {
        layout().scrollTop = offset;
      },
    };
    this.layout = new PageLayout(state, this.scrollDOM.style);
    this.word = composedWord.create(this);
    page.view = this;
  }
  get defaultLineHeight() {
    return this.layout.rowHeight;
  }
  /** The page draws no gutter, which would cover the left edge. */
  plugin = (of: unknown) => (of === composedWord ? this.word : null);
  private event(type: string, data = "") {
    composedWord.domEventObservers[type].call(this.word, { data }, this);
  }
  /** A word on the Pinyin keyboard, as the keyboard shows it key by key. */
  compose(...shown: string[]) {
    const { from, to } = this.state.selection.main;
    this.composed = { from, to };
    shown.forEach((text, i) => {
      this.event("keydown");
      if (i === 0) this.event("compositionstart");
      this.compositionStarted = true;
      this.event("compositionupdate", text);
      this.write(text, i === 0 ? ".start" : "");
    });
  }
  /** Puts `text` in the place of the composed word. */
  private write(text: string, start = "") {
    const { from, to } = this.composed;
    this.composed = { from, to: from + text.length };
    this.dispatch({
      changes: { from, to, insert: text },
      selection: { anchor: from + text.length },
      userEvent: `input.type.compose${start}`,
    });
  }
  /**
   * iOS ends the word as `text`, which CodeMirror reads from the page a frame
   * later ("read"), unless it updates before that ("dropped"). An update just
   * ahead leaves the finished word behind the unfinished one ("doubled").
   */
  endWord(text: string) {
    if (page.wordEnds === "never") return;
    this.event("compositionupdate", text);
    if (page.wordEnds === "doubled") {
      const { to } = this.composed;
      this.composed = { from: to, to };
      this.write(text);
    } else {
      this.unread = setTimer(() => this.write(text), 16);
    }
    if (page.wordEnds === "dropped") setTimer(() => this.dispatch({}), 10);
    this.compositionStarted = false;
    this.event("compositionend", text);
  }
  /** On the way to the Home Screen: a word of its own, begun by no key. */
  endWordAgain(text: string) {
    this.event("compositionstart");
    const { head } = this.state.selection.main;
    this.composed = { from: head, to: head };
    this.event("compositionupdate", text);
    this.write(text, ".start");
    this.event("compositionend", text);
  }
  /** The focus leaves the editor: iOS ends the word without its gaps. */
  loseWord() {
    if (!this.compositionStarted) return;
    const { from, to } = this.composed;
    const text = this.state.sliceDoc(from, to).replaceAll("\u2006", "");
    setTimer(() => this.compositionStarted && this.endWord(text), 20);
  }
  posAtCoords = ({ y }: { y: number }) => this.layout.rowAt(y);
  /** Null for a line too far off screen to be drawn. */
  coordsAtPos = (pos: number) => {
    const top = this.layout.topOf(pos);
    if (top < -DRAWN || top > EDITOR_HEIGHT + DRAWN) return null;
    return { top, bottom: top + this.layout.rowHeight };
  };
  /** The top and bottom of the cursor's row, on screen. */
  cursorRow() {
    const top = this.layout.topOf(this.state.selection.main.head);
    return { top, bottom: top + this.layout.rowHeight };
  }
  /** What a transaction asks to scroll to: a place of its own, or the cursor. */
  private scrollTarget({ effects, scrollIntoView }: cmState.Transaction): any {
    const effect = effects.find((e) => e.is(SCROLL_EFFECT));
    if (effect || !scrollIntoView) return effect?.value ?? {};
    const yMargin = this.state.facet(cursorScrollMargin).y;
    return { range: this.state.selection.main, y: "nearest", yMargin };
  }
  /**
   * Lays the new state out. CodeMirror 6.43 scrolls to what a transaction asks
   * for. Without that it adds what the text above the first row grew or shrank
   * by to the offset, which the browser has pulled back to the end by then.
   */
  private lay(transaction: cmState.Transaction) {
    const before = this.layout;
    this.layout = new PageLayout(this.state, this.scrollDOM.style);
    this.layout.scrollTop = before.scrollTop;
    const { range, y, yMargin } = this.scrollTarget(transaction);
    if (y === "start") {
      this.layout.scrollTop += this.layout.topOf(range.head) - yMargin;
    } else if (y === "nearest") {
      // CodeMirror's rule: `yMargin` holds at both edges, while a scroll margin
      // is a part of the editor that something covers.
      const covered = this.state
        .facet(scrollMargins)
        .map((source) => source(this as any)?.bottom ?? 0);
      const top = this.layout.topOf(range.head) - yMargin;
      const bottom =
        top + this.layout.rowHeight + 2 * yMargin + Math.max(0, ...covered);
      if (top < 0) this.layout.scrollTop += top;
      else if (bottom > EDITOR_HEIGHT) {
        this.layout.scrollTop += bottom - EDITOR_HEIGHT;
      }
    } else if (!transaction.docChanged) {
      const first = this.state.doc.lineAt(before.rowAt(PADDING)).from;
      this.layout.scrollTop +=
        this.layout.topOf(first) +
        this.layout.scrollTop -
        (before.topOf(first) + before.scrollTop);
    }
  }
  // Bound: CodeMirror's commands take it off the view.
  dispatch = (spec: cmState.Transaction | cmState.TransactionSpec) => {
    const startState = this.state;
    const transaction =
      spec instanceof cmState.Transaction ? spec : startState.update(spec);
    // An update draws the page again from the state, read or not.
    clearTimer(this.unread);
    this.state = transaction.state;
    this.lay(transaction);
    const { docChanged, state } = transaction;
    const update: any = {
      view: this,
      startState,
      state,
      docChanged,
      transactions: [transaction],
    };
    this.word.update(update);
    state
      .facet(cmView.EditorView.updateListener)
      .forEach((listener) => listener(update));
  };
  setState(state: cmState.EditorState) {
    this.state = state;
    this.layout = new PageLayout(state, this.scrollDOM.style);
  }
  scrollSnapshot = () => cmView.EditorView.scrollIntoView(0);
  requestMeasure() {}
  focus() {
    this.hasFocus = true;
  }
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
    "./composed-word": { composedWord },
  },
  (id) =>
    require(
      id.startsWith(".") ? path.join(SRC, "components/code-editor", id) : id,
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
      const container = CodeEditor(props).props;
      // Its container element, which the effects look for.
      container.ref.current = {};
      page.touch = () => container.onPointerDown?.();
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
    blur: () => setTimer(() => handle.current.blur(), BRIDGE_MS),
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
      scrollIntoView: true,
      userEvent: "input.type",
    });
  }
}
