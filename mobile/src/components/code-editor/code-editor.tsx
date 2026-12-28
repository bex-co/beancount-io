"use dom";

import { type Ref, useCallback, useEffect, useRef } from "react";
import {
  useDOMImperativeHandle,
  type DOMImperativeFactory,
  type DOMProps,
} from "expo/dom";
import {
  Decoration,
  type DecorationSet,
  Direction,
  EditorView,
  keymap,
  lineNumbers,
  highlightActiveLine,
  highlightActiveLineGutter,
  drawSelection,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";
import {
  Compartment,
  EditorState,
  Extension,
  Prec,
  RangeSetBuilder,
  Text,
} from "@codemirror/state";
import {
  defaultKeymap,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import {
  StreamLanguage,
  indentService,
  syntaxHighlighting,
  syntaxTree,
  HighlightStyle,
  indentUnit,
} from "@codemirror/language";
import { tags } from "@lezer/highlight";
import type { EditorTheme } from "@/types/theme-props";
import { rtlSourceParts } from "../../common/bidi";
import { editorThemeSpec, isSameEditorTheme } from "./editor-theme";
import { detectIndentUnit, INSERT_INDENT, wrapSelection } from "./indent-unit";
import { jumpScrollTop } from "./jump-scroll";
import { editorFontSize } from "./editor-font";
import { DRAFT_DEBOUNCE_MS } from "./editor-recovery";
import { amountRuns, lineColumns } from "./amount-runs";
import { EDITOR_LINE_SEPARATOR, editorText, pastedText } from "./editor-text";
import { type InputChange, undoPeriodShortcut } from "./period-shortcut";
import { editorHistory, isTextReplaced, replaceText } from "./replace-text";
import { placeAtNewSize } from "./text-size-place";
import { composedWord } from "./composed-word";
import { cursorSide } from "./cursor-side";
import {
  beancountIndent,
  copyBeancountState,
  startBeancountState,
  tokenizeBeancount,
  type BeancountState,
} from "./beancount-language";

// ─── Types (imported on the native side as well) ─────────────────────────────

export type InsertSpec = {
  text: string;
  seq: number;
  cursorOffset?: number;
};

export type EditorDocumentSpec = {
  value: string;
  epoch: number;
  /**
   * The saved text, when it differs from `value` (a draft put back after the
   * web view restarted): what "unsaved" is measured against (w21/342).
   */
  savedValue?: string;
};

/**
 * A text the screen saved outside the editor's own Save (Overwrite, Recreate):
 * "unsaved" is measured against it from now on. The editor keeps its own text,
 * which the screen's copy trails by whatever was typed since the last draft
 * (w23-routine/489).
 */
export type SavedSpec = {
  text: string;
  /** The document it was saved for: a later one brings its own saved text. */
  epoch: number;
  /** Changes with every save, so the same text saved again counts again. */
  seq: number;
};

/** Where the editor reports its text, debounced; set by the component. */
type DraftSink = {
  send: ((text: string, epoch: number) => void) | undefined;
  timer: ReturnType<typeof setTimeout> | null;
};

export interface CodeEditorRef extends DOMImperativeFactory {
  requestSave: () => void;
  /** Blur the editor, which hides the software keyboard. */
  blur: () => void;
}

export type CodeEditorProps = {
  ref?: Ref<CodeEditorRef>;
  dom?: DOMProps;
  documentSpec: EditorDocumentSpec;
  savedSpec?: SavedSpec | null;
  onEdit: (epoch: number, revision: number, isDirty: boolean) => Promise<void>;
  onSave: (value: string, epoch: number, revision: number) => Promise<boolean>;
  /**
   * The page has mounted. The second call is a web view that restarted; the
   * screen answers with the text to put back (w21/342).
   */
  onReady?: () => Promise<void>;
  /** The editor's text shortly after it changes, for that recovery. */
  onDraft?: (text: string, epoch: number) => Promise<void>;
  /** Serializable theme tokens from `colorTheme.editor` (palette.ts). */
  editorTheme: EditorTheme;
  beancount: boolean;
  readOnly?: boolean;
  /**
   * Takes no edits for a moment, while the screen reads a text to replace this
   * one (`useEditorLock`). The cursor and the keyboard stay, unlike `readOnly`.
   */
  locked?: boolean;
  /** The text the editor was locked with. */
  onLocked?: (text: string, epoch: number) => Promise<void>;
  /** Bottom inset (px) so CM6 scrolls above the keyboard accessory and keyboard */
  keyboardInset: number;
  /** The platform's text scale (`useWindowDimensions().fontScale`). */
  fontScale: number;
  insertSpec: InsertSpec | null;
  jumpToLine: number | null;
  /** Changes with every request to jump, so the same line asked twice jumps twice (w21/942). */
  jumpSeq?: number;
};

// ─── Beancount StreamLanguage ─────────────────────────────────────────────────

const beancountStreamLanguage = StreamLanguage.define<BeancountState>({
  startState: startBeancountState,
  token: tokenizeBeancount,
  copyState: copyBeancountState,
});

// A wrapped line breaks at its last space that fits, and in `-120.40 USD` that
// was the one before the currency, which went to a line of its own
// (w23-routine/427). Each amount is marked `white-space: pre`, so the line
// breaks before it and the amount moves whole. An outer decoration, so the
// highlighter's number and currency spans do not split the mark at the space.
const amountRunMark = Decoration.mark({ class: "cm-amount" });

// A Persian or Hebrew name, the spaces after it and the amount are one
// right-to-left run, so `Expenses:בית  15.00 USD` was drawn with the 15.00
// before the name (w23-routine/577). Each such name, string and comment is
// isolated, as `isolateSourceLine` does for text that is only read. An outer
// decoration too: one element around all the words of a string. CodeMirror is
// given the direction the page has, or the cursor would stop elsewhere.
const isolateMark = (direction: Direction) =>
  Decoration.mark({
    attributes: {
      style: `direction: ${direction === Direction.RTL ? "rtl" : "ltr"}; unicode-bidi: isolate`,
    },
    bidiIsolate: direction,
  });
const rtlMark = isolateMark(Direction.RTL);
const ltrMark = isolateMark(Direction.LTR);

/** The columns one line of the editor holds, from its first line's box. */
function editorLineColumns(view: EditorView): number {
  const line = view.contentDOM.querySelector<HTMLElement>(".cm-line");
  if (!line) return 0;
  const style = getComputedStyle(line);
  return lineColumns(
    line.clientWidth -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight),
    view.defaultCharacterWidth,
  );
}

type SourceMarks = { amounts: DecorationSet; isolates: DecorationSet };

function sourceMarks(view: EditorView, columns: number): SourceMarks {
  const amounts = new RangeSetBuilder<Decoration>();
  const isolates = new RangeSetBuilder<Decoration>();
  const { doc } = view.state;
  const { from, to } = view.viewport;
  // A string that opened above the viewport: its first line is a string token.
  let inString =
    syntaxTree(view.state).resolveInner(doc.lineAt(from).from, 1).name ===
    "string";
  for (let pos = from; pos <= to;) {
    const line = doc.lineAt(pos);
    const { runs, endsInString } = amountRuns(line.text, {
      startsInString: inString,
      maxLength: columns,
    });
    for (const run of runs) {
      amounts.add(line.from + run.from, line.from + run.to, amountRunMark);
    }
    for (const { from, to, rtl } of rtlSourceParts(line.text, inString)) {
      isolates.add(line.from + from, line.from + to, rtl ? rtlMark : ltrMark);
    }
    inString = endsInString;
    pos = line.to + 1;
  }
  return { amounts: amounts.finish(), isolates: isolates.finish() };
}

class SourceMarksView {
  columns: number;
  marks: SourceMarks;

  constructor(view: EditorView) {
    this.columns = editorLineColumns(view);
    this.marks = sourceMarks(view, this.columns);
  }

  update(update: ViewUpdate) {
    // A new width or text size changes which amounts fit on a line.
    const columns = update.geometryChanged
      ? editorLineColumns(update.view)
      : this.columns;
    if (
      columns !== this.columns ||
      update.docChanged ||
      update.viewportChanged ||
      syntaxTree(update.state) !== syntaxTree(update.startState)
    ) {
      this.columns = columns;
      this.marks = sourceMarks(update.view, columns);
    }
  }
}

const sourceMarksPlugin = ViewPlugin.fromClass(SourceMarksView, {
  provide: (plugin) => {
    const marks = (kind: keyof SourceMarks) => (view: EditorView) =>
      view.plugin(plugin)?.marks[kind] ?? Decoration.none;
    return [
      EditorView.outerDecorations.of(marks("amounts")),
      EditorView.outerDecorations.of(marks("isolates")),
      EditorView.bidiIsolatedRanges.of(marks("isolates")),
    ];
  },
});

// iOS's "." shortcut replaced the first of two typed spaces with a period, so
// `Assets:Cash  -10.05 USD` read `Assets:Cash. -10.05 USD` (w23-routine/448).
// Typed input only: a paste or the accessory bar's insert is left alone.
const keepTypedSpaces = EditorState.transactionFilter.of((tr) => {
  if (!tr.docChanged || !tr.isUserEvent("input.type")) return tr;
  const { doc, selection } = tr.startState;
  const changes: InputChange[] = [];
  tr.changes.iterChanges((from, to, _fromB, _toB, inserted) =>
    changes.push({ from, to, inserted: inserted.toString() }),
  );
  const undone = undoPeriodShortcut(
    (from, to) => doc.sliceString(from, to),
    selection.ranges.length === 1 && selection.main.empty
      ? selection.main.head
      : null,
    changes,
  );
  if (!undone) return tr;
  // The same length as the period it replaces, so the selection still fits.
  return {
    changes: { from: undone.from, to: undone.to, insert: undone.inserted },
    selection: tr.newSelection,
    scrollIntoView: tr.scrollIntoView,
    userEvent: "input.type",
  };
});

// Enter indents a posting under its header and puts a new date at column 0
// (w21/338); without a rule the line's own indentation was copied, so a date
// typed after a posting was indented and bean-check refused it ("unexpected
// INDENT"). An indent service rather than the stream parser's `indent`, since
// only the service is told which position is being indented. The line "above"
// is the one before that position: the text before the cursor on Enter.
const beancountLanguage: Extension = [
  beancountStreamLanguage,
  indentService.of((cx, pos) =>
    beancountIndent(cx.lineAt(pos, -1).text, cx.textAfterPos(pos), cx.unit),
  ),
  sourceMarksPlugin,
  EditorView.baseTheme({ ".cm-amount": { whiteSpace: "pre" } }),
  cursorSide,
  keepTypedSpaces,
];

// ─── Theme extensions ─────────────────────────────────────────────────────────

function buildThemeExtensions(c: EditorTheme, fontSize: number): Extension[] {
  const editorThemeExt = EditorView.theme(editorThemeSpec(c, fontSize), {
    dark: c.dark,
  });

  const highlightStyle = HighlightStyle.define([
    { tag: tags.comment, color: c.comment, fontStyle: "italic" },
    { tag: tags.keyword, color: c.keyword, fontWeight: "bold" },
    { tag: tags.string, color: c.string },
    { tag: tags.number, color: c.number },
    { tag: tags.variableName, color: c.account },
    { tag: tags.tagName, color: c.tag },
    { tag: tags.labelName, color: c.tag },
    { tag: tags.typeName, color: c.currency },
    { tag: tags.atom, color: c.keyword },
  ]);

  return [editorThemeExt, syntaxHighlighting(highlightStyle)];
}

/**
 * Room kept between the cursor and the edge of the visible text: more than the
 * line's own spacing at the largest text size, so the whole line shows.
 */
const CURSOR_MARGIN_PX = 8;

type EditorAccess = { readOnly: boolean; locked: boolean };

function accessExtensions({ readOnly, locked }: EditorAccess): Extension {
  return [
    EditorState.readOnly.of(readOnly || locked),
    EditorView.editable.of(!readOnly),
  ];
}

function buildExtensions(
  editorTheme: EditorTheme,
  onEditRef: {
    current: (
      epoch: number,
      revision: number,
      isDirty: boolean,
    ) => Promise<void>;
  },
  documentEpochRef: { current: number },
  editRevisionRef: { current: number },
  savedDocumentRef: { current: Text },
  requestSaveRef: { current: () => void },
  themeCompartment: Compartment,
  access: EditorAccess,
  accessCompartment: Compartment,
  beancount: boolean,
  languageCompartment: Compartment,
  fontSize: number,
  draftSink: DraftSink,
  keyboardInsetRef: { current: number },
): Extension[] {
  return [
    // The editor runs on under the keyboard and the insert bar, so without this
    // CodeMirror took a line behind them for a visible one, and typing, Return
    // and the bar's keys left the cursor there (w23-routine/495).
    EditorView.scrollMargins.of(() => ({ bottom: keyboardInsetRef.current })),
    EditorView.cursorScrollMargin.of(CURSOR_MARGIN_PX),
    // A lone carriage return is a character, as Beancount reads it (w21/815).
    EditorState.lineSeparator.of(EDITOR_LINE_SEPARATOR),
    EditorView.clipboardInputFilter.of((text) => pastedText(text)),
    accessCompartment.of(accessExtensions(access)),
    editorHistory,
    composedWord,
    lineNumbers(),
    highlightActiveLine(),
    highlightActiveLineGutter(),
    drawSelection(),
    // The document's own: a tab for a tab-indented file (w21/339).
    indentUnit.compute(["doc"], (state) =>
      detectIndentUnit(state.doc.toString()),
    ),
    // Wrapping is not a language concern: a phone-width editor wraps every
    // file, and only Beancount files add the language mode.
    EditorView.lineWrapping,
    languageCompartment.of(beancount ? beancountLanguage : []),
    themeCompartment.of(buildThemeExtensions(editorTheme, fontSize)),
    // Disable autocorrect / autocapitalize on the contenteditable
    EditorView.contentAttributes.of({
      autocorrect: "off",
      autocapitalize: "none",
      spellcheck: "false",
      "data-gramm": "false",
    }),
    EditorView.updateListener.of((update) => {
      // The screen knows a text it sent itself: only edits are reported.
      if (update.docChanged && !update.transactions.some(isTextReplaced)) {
        editRevisionRef.current += 1;
        void onEditRef.current(
          documentEpochRef.current,
          editRevisionRef.current,
          !update.state.doc.eq(savedDocumentRef.current),
        );
        if (draftSink.send) {
          if (draftSink.timer) clearTimeout(draftSink.timer);
          const view = update.view;
          draftSink.timer = setTimeout(() => {
            draftSink.timer = null;
            draftSink.send?.(wholeText(view), documentEpochRef.current);
          }, DRAFT_DEBOUNCE_MS);
        }
      }
    }),
    Prec.highest(
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            requestSaveRef.current();
            return true;
          },
        },
      ]),
    ),
    keymap.of([indentWithTab, ...defaultKeymap, ...historyKeymap]),
  ];
}

/** Runs `act` once the word an iOS keyboard is still composing has ended. */
function afterWord(view: EditorView, act: () => void) {
  const word = view.plugin(composedWord);
  if (word) word.afterWord(act);
  else act();
}

/** The editor's text, without the gaps iOS shows in a word being composed. */
function wholeText(view: EditorView): string {
  return view.plugin(composedWord)?.text() ?? view.state.doc.toString();
}

/** An insert-bar key: its text at the cursor, or around the selection. */
function insertAtCursor(view: EditorView, insertSpec: InsertSpec) {
  const { from, to } = view.state.selection.main;
  // ⇥ stands for one unit of this document's indentation.
  const text =
    insertSpec.text === INSERT_INDENT
      ? view.state.facet(indentUnit)
      : insertSpec.text;
  // A pair (`""`) around a selection wraps it rather than replacing it.
  const wrapped = wrapSelection(
    text,
    insertSpec.cursorOffset,
    view.state.sliceDoc(from, to),
  );
  if (wrapped) {
    view.dispatch(
      view.state.update({
        changes: { from, to, insert: wrapped.text },
        selection: {
          anchor: from + wrapped.selectFrom,
          head: from + wrapped.selectTo,
        },
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    view.focus();
    return;
  }
  const cursorOffset = Math.max(
    0,
    Math.min(insertSpec.cursorOffset ?? text.length, text.length),
  );
  view.dispatch(
    view.state.update({
      changes: { from, to, insert: text },
      selection: { anchor: from + cursorOffset },
      scrollIntoView: true,
      userEvent: "input",
    }),
  );
  view.focus();
}

/** The part of the cursor, 0 to 1, that shows above what covers the editor. */
function shownPartOfCursor(view: EditorView, covered: number): number {
  const cursor = view.coordsAtPos(view.state.selection.main.head);
  // Too far away for its line to be drawn.
  if (!cursor) return 0;
  const { top, bottom } = view.scrollDOM.getBoundingClientRect();
  const shown =
    Math.min(cursor.bottom, bottom - covered) - Math.max(cursor.top, top);
  return Math.max(0, shown / (cursor.bottom - cursor.top));
}

function jumpToEditorLine(
  view: EditorView,
  target: number,
  getKeyboardInset: () => number,
): () => void {
  const lineNum = Math.max(1, Math.min(target, view.state.doc.lines));
  const line = view.state.doc.line(lineNum);

  view.dispatch({
    selection: { anchor: line.from },
    effects: EditorView.scrollIntoView(line.from, { y: "center" }),
  });
  view.focus();

  const doMeasuredScroll = () => {
    view.requestMeasure({
      read(v) {
        return {
          top: v.lineBlockAt(line.from).top,
          clientH: v.scrollDOM.clientHeight,
        };
      },
      write(data, v) {
        if (data.top > 0) {
          // The middle of what the keyboard leaves visible, read when it runs:
          // the keyboard may rise after the jump begins (w21/340).
          v.scrollDOM.scrollTop = jumpScrollTop(
            data.top,
            data.clientH,
            getKeyboardInset(),
          );
        }
      },
    });
  };

  // At once, then again as the layout settles.
  doMeasuredScroll();
  const timers = [100, 500, 1000].map((delay) =>
    setTimeout(doMeasuredScroll, delay),
  );
  return () => timers.forEach(clearTimeout);
}

// ─── Component ────────────────────────────────────────────────────────────────

export default function CodeEditor({
  ref,
  documentSpec,
  savedSpec,
  onEdit,
  onSave,
  onReady,
  onDraft,
  onLocked,
  editorTheme,
  beancount,
  readOnly = false,
  locked = false,
  keyboardInset,
  fontScale,
  insertSpec,
  jumpToLine,
  jumpSeq,
}: CodeEditorProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<EditorView | null>(null);
  // Read when a jump scrolls, not when it starts: the keyboard may rise after.
  const keyboardInsetRef = useRef(keyboardInset);
  keyboardInsetRef.current = keyboardInset;
  // How the keyboard left the page when it hid, until the next touch or jump:
  // the part of the cursor that showed, and how far the end of the file came
  // down.
  const pageAtHideRef = useRef<{
    cursorPart: number;
    pulledBack: number;
  } | null>(null);
  const onEditRef = useRef(onEdit);
  const onSaveRef = useRef(onSave);
  const onReadyRef = useRef(onReady);
  const onLockedRef = useRef(onLocked);
  const draftSinkRef = useRef<DraftSink>({ send: undefined, timer: null });
  const documentEpochRef = useRef(documentSpec.epoch);
  const editRevisionRef = useRef(0);
  const savedDocumentRef = useRef(
    Text.of(editorText(documentSpec.value).split("\n")),
  );
  const requestSaveRef = useRef<() => void>(() => undefined);
  const themeCompartmentRef = useRef(new Compartment());
  const accessCompartmentRef = useRef(new Compartment());
  const languageCompartmentRef = useRef(new Compartment());
  const appliedAccessRef = useRef<EditorAccess>({ readOnly, locked });
  const appliedThemeRef = useRef(editorTheme);
  const fontSize = editorFontSize(fontScale);
  const appliedFontSizeRef = useRef(fontSize);
  const appliedLanguageRef = useRef(beancount);
  const prevInsertSeq = useRef<number | null>(null);
  // Tracks the most-recent jump target so the value effect can fire it
  // after the full content is loaded (the Expo DOM bridge may deliver
  // value="" on first render and the real content on the next one).
  const pendingJumpRef = useRef<number | null>(jumpToLine);

  // Keep callback refs current
  useEffect(() => {
    onEditRef.current = onEdit;
  }, [onEdit]);
  useEffect(() => {
    onSaveRef.current = onSave;
  }, [onSave]);
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);
  useEffect(() => {
    onLockedRef.current = onLocked;
  }, [onLocked]);
  useEffect(() => {
    // Without a screen listening there is nothing to report, and no timer to
    // keep (w21/342).
    draftSinkRef.current.send = onDraft
      ? (text, epoch) => void onDraft(text, epoch).catch(() => undefined)
      : undefined;
  }, [onDraft]);

  // A save finished: edits made since it began are still unsaved.
  const markSaved = useCallback((document: Text) => {
    savedDocumentRef.current = document;
    const view = viewRef.current;
    if (!view) return;
    void onEditRef.current(
      documentEpochRef.current,
      editRevisionRef.current,
      !view.state.doc.eq(document),
    );
  }, []);

  requestSaveRef.current = () => {
    const view = viewRef.current;
    if (!view) return;
    afterWord(view, () => {
      if (view.state.readOnly) return;
      const document = view.state.doc;
      // A clean buffer has nothing to save: the Save button is disabled for it,
      // and a hardware keyboard's Cmd-S sent the same text back as a write
      // (w21/941).
      if (document.eq(savedDocumentRef.current)) return;
      const content = document.toString();
      const epoch = documentEpochRef.current;
      const revision = editRevisionRef.current;
      void onSaveRef
        .current(content, epoch, revision)
        .then((saved) => {
          if (saved && epoch === documentEpochRef.current) markSaved(document);
        })
        .catch(() => undefined);
    });
  };

  useDOMImperativeHandle(
    ref ?? null,
    () => ({
      requestSave() {
        requestSaveRef.current();
      },
      blur() {
        const view = viewRef.current;
        if (view) afterWord(view, () => view.contentDOM.blur());
      },
    }),
    [],
  );

  // Prevent the WebView document from scrolling so CM6's own scroller
  // handles all scroll — without this the body can scroll, making scrollDOM
  // scrollTop always 0 and jump-to-line a no-op.
  useEffect(() => {
    document.documentElement.style.height = "100%";
    document.documentElement.style.overflow = "hidden";
    document.body.style.height = "100%";
    document.body.style.overflow = "hidden";
    document.body.style.margin = "0";
    // iOS scrolls it all the same, to bring a field out from under the keyboard.
    // The editor makes that room itself (`keyboardInset`), so a line tapped low
    // on the screen went up twice, to the top of what the keyboard leaves.
    const undoPageScroll = () => {
      if (window.scrollY !== 0) window.scrollTo(0, 0);
    };
    window.addEventListener("scroll", undoPageScroll);
    return () => window.removeEventListener("scroll", undoPageScroll);
  }, []);

  // Mount editor once
  useEffect(() => {
    if (!containerRef.current) return;

    const state = EditorState.create({
      doc: editorText(documentSpec.value),
      extensions: buildExtensions(
        editorTheme,
        onEditRef,
        documentEpochRef,
        editRevisionRef,
        savedDocumentRef,
        requestSaveRef,
        themeCompartmentRef.current,
        appliedAccessRef.current,
        accessCompartmentRef.current,
        beancount,
        languageCompartmentRef.current,
        appliedFontSizeRef.current,
        draftSinkRef.current,
        keyboardInsetRef,
      ),
    });

    const view = new EditorView({ state, parent: containerRef.current });
    viewRef.current = view;
    // The page is up. A second announcement means the web view restarted and
    // the screen puts the draft back (w21/342).
    void onReadyRef.current?.()?.catch(() => undefined);

    return () => {
      if (draftSinkRef.current.timer) clearTimeout(draftSinkRef.current.timer);
      view.destroy();
      viewRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Replace the document only for an explicit load/reload epoch. CodeMirror
  // owns local edits; mirroring every keystroke back as a prop would race over
  // Expo's asynchronous DOM bridge and reset the cursor.
  useEffect(() => {
    const view = viewRef.current;
    if (!view) return;
    documentEpochRef.current = documentSpec.epoch;
    editRevisionRef.current = 0;

    const text = editorText(documentSpec.value);
    if (view.state.doc.length > 0) {
      if (text !== view.state.doc.toString()) replaceText(view, text);
    } else if (text !== "") {
      // The first load, or a file that was empty: no place to keep.
      view.setState(
        EditorState.create({
          doc: text,
          extensions: buildExtensions(
            appliedThemeRef.current,
            onEditRef,
            documentEpochRef,
            editRevisionRef,
            savedDocumentRef,
            requestSaveRef,
            themeCompartmentRef.current,
            appliedAccessRef.current,
            accessCompartmentRef.current,
            appliedLanguageRef.current,
            languageCompartmentRef.current,
            appliedFontSizeRef.current,
            draftSinkRef.current,
            keyboardInsetRef,
          ),
        }),
      );
    }
    // Unsaved is measured against the saved text, which is not the text shown
    // when a draft was put back after the web view restarted (w21/342).
    savedDocumentRef.current =
      documentSpec.savedValue === undefined ||
      documentSpec.savedValue === documentSpec.value
        ? view.state.doc
        : Text.of(editorText(documentSpec.savedValue).split("\n"));

    const target = pendingJumpRef.current;
    if (target && view.state.doc.lines > 1) {
      return jumpToEditorLine(view, target, () => keyboardInsetRef.current);
    }
    return undefined;
  }, [documentSpec.epoch, documentSpec.value, documentSpec.savedValue]);

  // Below the effect above, so the epoch is that of the document on screen. A
  // text saved for an earlier one is skipped: the web view has restarted since,
  // and the draft put back came with its own saved text.
  useEffect(() => {
    if (savedSpec?.epoch !== documentEpochRef.current) return;
    markSaved(Text.of(editorText(savedSpec.text).split("\n")));
  }, [markSaved, savedSpec?.epoch, savedSpec?.seq, savedSpec?.text]);

  useEffect(() => {
    appliedLanguageRef.current = beancount;
    viewRef.current?.dispatch({
      effects: languageCompartmentRef.current.reconfigure(
        beancount ? beancountLanguage : [],
      ),
    });
  }, [beancount]);

  // Reconfigure only theme extensions, preserving document, selection, undo, and
  // the reader's place.
  // Compare by value: the DOM bridge re-serializes props on every native
  // render, so `editorTheme` is a new object each time even when nothing
  // changed, and reconfiguring on reference change alone would leak style
  // modules and re-highlight the document on every keyboard/dirty-flag tick.
  useEffect(() => {
    if (
      isSameEditorTheme(appliedThemeRef.current, editorTheme) &&
      appliedFontSizeRef.current === fontSize
    ) {
      return;
    }
    const sizeRatio = fontSize / appliedFontSizeRef.current;
    appliedThemeRef.current = editorTheme;
    appliedFontSizeRef.current = fontSize;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: [
        themeCompartmentRef.current.reconfigure(
          buildThemeExtensions(editorTheme, fontSize),
        ),
        placeAtNewSize(view, sizeRatio),
      ],
    });
  }, [editorTheme, fontSize]);

  // Below the document's effect, so a text that comes in with the unlock is in
  // place before the next key.
  useEffect(() => {
    const access = { readOnly, locked };
    appliedAccessRef.current = access;
    const view = viewRef.current;
    if (!view) return;
    view.dispatch({
      effects: accessCompartmentRef.current.reconfigure(
        accessExtensions(access),
      ),
    });
    if (!locked) return;
    // Nothing is typed from here on, so this is the text the screen can copy.
    void onLockedRef
      .current?.(wholeText(view), documentEpochRef.current)
      ?.catch(() => undefined);
  }, [readOnly, locked]);

  // Insert text at cursor (from accessory bar)
  useEffect(() => {
    const view = viewRef.current;
    if (!view || !insertSpec || readOnly || locked) return;
    if (insertSpec.seq === prevInsertSeq.current) return;
    prevInsertSeq.current = insertSpec.seq;
    afterWord(view, () => {
      if (!view.state.readOnly) insertAtCursor(view, insertSpec);
    });
  }, [insertSpec, readOnly, locked]);

  // Jump to a specific line.  Guards against a 1-line doc (content not yet
  // loaded via the Expo bridge) — in that case the value effect will retry.
  useEffect(() => {
    pendingJumpRef.current = jumpToLine;
    const view = viewRef.current;
    if (!view || !jumpToLine || view.state.doc.lines <= 1) return;
    pageAtHideRef.current = null;
    return jumpToEditorLine(view, jumpToLine, () => keyboardInsetRef.current);
  }, [jumpToLine, jumpSeq]);

  // Room to scroll the last line above the insert bar and the keyboard, and the
  // cursor brought there as they rise. Hiding them uncovers text, so the page
  // stays where the reader has it.
  // iOS also hides the keyboard for an alert, Notification Center or another
  // app, and shows it again afterwards. The page then goes back to where it was,
  // and to the cursor only if less of it shows than before (w23-routine/504).
  useEffect(() => {
    const view = viewRef.current;
    if (!view || keyboardInset <= 0) return;
    const { scrollDOM } = view;
    const pageAtHide = pageAtHideRef.current;
    scrollDOM.style.paddingBottom = `${keyboardInset}px`;
    if (pageAtHide) scrollDOM.scrollTop += pageAtHide.pulledBack;
    if (
      !pageAtHide ||
      // More than the browser's rounding of the scroll offset.
      pageAtHide.cursorPart - shownPartOfCursor(view, keyboardInset) > 0.1
    ) {
      view.dispatch({
        effects: EditorView.scrollIntoView(view.state.selection.main.head, {
          yMargin: CURSOR_MARGIN_PX,
        }),
      });
    }
    // Before the keyboard hides, or another height takes this one's place.
    return () => {
      if (viewRef.current !== view) return;
      const cursorPart = shownPartOfCursor(view, keyboardInset);
      const { scrollTop } = scrollDOM;
      scrollDOM.style.paddingBottom = "";
      pageAtHideRef.current = {
        cursorPart,
        pulledBack: scrollTop - scrollDOM.scrollTop,
      };
    };
  }, [keyboardInset]);

  return (
    <div
      ref={containerRef}
      // A tap on the text brings the keyboard up for the line that was tapped,
      // which may be the one the cursor was on already.
      onPointerDown={() => {
        pageAtHideRef.current = null;
      }}
      style={{
        position: "fixed",
        inset: 0,
        overflow: "hidden",
        backgroundColor: editorTheme.background,
      }}
    />
  );
}
