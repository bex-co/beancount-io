import type * as monaco from "monaco-editor";
import {
  completionTarget,
  escapeBeancountString,
  fileVocabulary,
  matchNames,
  rankNames,
  transactionSnippet,
} from "./beancount-completion";
import { alignLine } from "./monaco-beancount-actions";

/** Names the ledger already uses, beyond the open file's own. */
type LedgerNames = "account" | "payee" | "narration" | "currency";

/** Where an editor's suggestions come from: its ledger and its language. */
export interface BeancountSuggestions {
  /** Read when a suggestion needs it; a failed read offers none. */
  load: (names: LedgerNames) => Promise<readonly string[]>;
  /** Today in the reader's time zone, `yyyy-MM-dd`. */
  today: () => string;
  /**
   * The column the ledger lines currencies up at (Fava's `currency-column`),
   * read each time amounts are aligned; undefined keeps Fava's default.
   */
  currencyColumn: () => number | undefined;
  /** The transaction template's description in the list. */
  newTransactionLabel: string;
  /**
   * How many to list at once, where a full list of finger-sized rows would
   * cover the text being written. Typing still searches them all.
   */
  limit?: number;
}

/**
 * Monaco registers one provider per language, shared by every editor on the
 * page; each editor's text model says which ledger it completes from.
 */
const sources = new WeakMap<monaco.editor.ITextModel, BeancountSuggestions>();

/** Complete this editor's Beancount text from `suggestions`. */
export function attachBeancountSuggestions(
  editor: monaco.editor.IStandaloneCodeEditor,
  suggestions: BeancountSuggestions,
): void {
  const model = editor.getModel();
  if (model) sources.set(model, suggestions);
}

const DIRECTIVES = [
  "open",
  "close",
  "balance",
  "pad",
  "price",
  "commodity",
  "note",
  "document",
  "event",
  "query",
  "custom",
];
const STATEMENTS = ["option", "include", "plugin", "pushtag", "poptag"];

/** Suggestion options for a Beancount editor. */
export const beancountSuggestOptions: monaco.editor.IStandaloneEditorConstructionOptions =
  {
    // Payees and narrations are strings, where Monaco stays quiet by default.
    quickSuggestions: { other: true, comments: false, strings: true },
    // Only names the ledger knows, not every word in the file.
    wordBasedSuggestions: "off",
    // Enter after a fully typed "USD" starts the next line.
    acceptSuggestionOnEnter: "smart",
    // Entries are written at the end of a file: the list may go past the
    // editor's edge, and the last line keeps clear of it.
    fixedOverflowWidgets: true,
    cursorSurroundingLines: 3,
    padding: { bottom: 80 },
    suggest: {
      // The names speak for themselves.
      showIcons: false,
      // Keep suggesting in the transaction template. Monaco 0.55 turns this
      // on whenever `suggest` is given without it.
      snippetsPreventQuickSuggestions: false,
    },
  };

/** Runs in the editor once the `txn` template is in: Monaco's command id. */
const TRANSACTION_STARTED = "beancount.transactionStarted";

/**
 * Once the caret leaves the transaction that starts on `startLine`, line its
 * amounts up at the ledger's currency column, as Align Amounts does. Only
 * that entry's lines change, and only once.
 */
function alignWhenLeft(
  editor: monaco.editor.IStandaloneCodeEditor,
  startLine: number,
  currencyColumn: () => number | undefined,
): void {
  const model = editor.getModel();
  if (!model || startLine < 1 || startLine > model.getLineCount()) return;
  // Follows the line while lines above it come and go.
  const marker = editor.createDecorationsCollection([
    {
      range: {
        startLineNumber: startLine,
        startColumn: 1,
        endLineNumber: startLine,
        endColumn: 1,
      },
      options: {},
    },
  ]);
  const listeners: monaco.IDisposable[] = [];
  const stop = () => {
    for (const listener of listeners.splice(0)) listener.dispose();
    marker.clear();
  };
  listeners.push(
    editor.onDidChangeModel(stop),
    editor.onDidDispose(stop),
    editor.onDidChangeCursorPosition(({ position }) => {
      const first = marker.getRange(0)?.startLineNumber;
      if (!first) return stop();
      // Its postings, the template's still empty last one included.
      let last = first;
      while (
        last < model.getLineCount() &&
        /^\s/.test(model.getLineContent(last + 1))
      ) {
        last += 1;
      }
      if (position.lineNumber >= first && position.lineNumber <= last) return;
      stop();
      const column = currencyColumn();
      const edits: monaco.editor.IIdentifiedSingleEditOperation[] = [];
      for (let line = first + 1; line <= last; line += 1) {
        const text = model.getLineContent(line);
        const aligned = alignLine(text, column);
        if (aligned === text) continue;
        edits.push({
          range: {
            startLineNumber: line,
            startColumn: 1,
            endLineNumber: line,
            endColumn: text.length + 1,
          },
          text: aligned,
        });
      }
      if (edits.length === 0) return;
      // Its own Undo step, apart from the typing (w4/969).
      editor.pushUndoStop();
      editor.executeEdits("align-transaction", edits);
      editor.pushUndoStop();
    }),
  );
}

export async function beancountCompletions(
  monacoInstance: typeof monaco,
  model: monaco.editor.ITextModel,
  position: monaco.IPosition,
): Promise<monaco.languages.CompletionList> {
  const none = { suggestions: [] };
  const source = sources.get(model);
  if (!source) return none;
  const target = completionTarget(
    model.getLineContent(position.lineNumber),
    position.column - 1,
  );
  if (!target) return none;

  const { kind, typed, rest } = target;
  const { CompletionItemKind, CompletionItemInsertTextRule } =
    monacoInstance.languages;
  const insert = {
    startLineNumber: position.lineNumber,
    endLineNumber: position.lineNumber,
    startColumn: position.column - typed.length,
    endColumn: position.column,
  };
  const range = {
    insert,
    replace: { ...insert, endColumn: position.column + rest.length },
  };
  const list = (
    names: readonly string[],
    itemKind: monaco.languages.CompletionItemKind,
    insertText: (name: string) => string = (name) => name,
  ): monaco.languages.CompletionList => {
    const { limit } = source;
    const found = limit === undefined ? names : matchNames(names, typed);
    const shown = found.slice(0, limit);
    return {
      suggestions: shown.map((name, index) => ({
        label: name,
        kind: itemKind,
        insertText: insertText(name),
        range,
        sortText: String(index).padStart(6, "0"),
      })),
      // Asks again as more is typed, so names left out can come up.
      incomplete: shown.length < found.length,
    };
  };
  const load = (names: LedgerNames) =>
    source.load(names).catch((): readonly string[] => []);

  if (kind === "directive") {
    return list(DIRECTIVES, CompletionItemKind.Keyword);
  }

  const vocabulary = fileVocabulary(model.getValue(), position.lineNumber);
  if (kind === "entry") {
    const today = source.today();
    const currency =
      rankNames([], vocabulary.currency)[0] ?? (await load("currency"))[0];
    const transaction = {
      label: { label: "txn", detail: `  ${source.newTransactionLabel}` },
      // "txn" or today's date finds it.
      filterText: /^\d/.test(typed) ? `${today} txn` : "txn",
      kind: CompletionItemKind.Snippet,
      insertText: transactionSnippet(today, currency),
      insertTextRules: CompletionItemInsertTextRule.InsertAsSnippet,
      // The payee comes first: offer the ledger's at once.
      command: {
        id: TRANSACTION_STARTED,
        title: "",
        arguments: [model.uri.toString(), position.lineNumber],
      },
      range,
      sortText: "0",
    };
    const others = /^\d/.test(typed)
      ? list([today], CompletionItemKind.Value)
      : list(STATEMENTS, CompletionItemKind.Keyword);
    return { ...others, suggestions: [transaction, ...others.suggestions] };
  }
  if (kind === "tag" || kind === "link") {
    return list(rankNames([], vocabulary[kind]), CompletionItemKind.Reference);
  }
  const names = rankNames(await load(kind), vocabulary[kind]);
  switch (kind) {
    case "account":
      return list(names, CompletionItemKind.Field);
    case "currency":
      return list(names, CompletionItemKind.Unit);
    default:
      return list(
        names.filter((name) => !/[\r\n]/.test(name)),
        CompletionItemKind.Text,
        escapeBeancountString,
      );
  }
}

/** Complete Beancount text in every editor with suggestions attached. */
export function registerBeancountCompletions(
  monacoInstance: typeof monaco,
): void {
  monacoInstance.editor.registerCommand(
    TRANSACTION_STARTED,
    (_accessor, uri: string, line: number) => {
      const editor = monacoInstance.editor
        .getEditors()
        .find((item) => item.getModel()?.uri.toString() === uri);
      const model = editor?.getModel();
      if (!editor || !model) return;
      alignWhenLeft(editor as monaco.editor.IStandaloneCodeEditor, line, () =>
        sources.get(model)?.currencyColumn(),
      );
      editor.trigger("new-transaction", "editor.action.triggerSuggest", {});
    },
  );
  monacoInstance.languages.registerCompletionItemProvider("beancount", {
    triggerCharacters: ['"', ":", "#", "^", "-"],
    provideCompletionItems: (model, position) =>
      beancountCompletions(monacoInstance, model, position),
  });
}

/**
 * Start a transaction at the end of the file, where today's entries go, one
 * blank line after the last one. (Typing `txn` starts one at the caret.)
 */
export async function insertTransaction(
  editor: monaco.editor.IStandaloneCodeEditor,
  suggestions: BeancountSuggestions,
): Promise<void> {
  const before = editor.getModel();
  if (!before) return;
  const currency =
    rankNames([], fileVocabulary(before.getValue()).currency)[0] ??
    (await suggestions.load("currency").catch(() => []))[0];
  // The editor may have closed, or opened another file, meanwhile.
  const model = editor.getModel();
  if (!model || model !== before) return;

  const end = model.getLineCount();
  let last = end;
  while (last > 0 && model.getLineContent(last).trim() === "") last -= 1;
  const prefix = last === 0 ? "" : "\n\n";

  // Replace whatever blank lines end the file.
  editor.setSelection({
    startLineNumber: Math.max(last, 1),
    startColumn: last === 0 ? 1 : model.getLineMaxColumn(last),
    endLineNumber: end,
    endColumn: model.getLineMaxColumn(end),
  });
  editor.focus();
  editor
    .getContribution<
      monaco.editor.IEditorContribution & {
        insert(template: string, options: { adjustWhitespace: boolean }): void;
      }
    >("snippetController2")
    ?.insert(`${prefix}${transactionSnippet(suggestions.today(), currency)}`, {
      // The last posting's indent is not the new entry's.
      adjustWhitespace: false,
    });
  const first = last === 0 ? 1 : last + 2;
  editor.revealLinesInCenterIfOutsideViewport(first, first + 3);
  alignWhenLeft(editor, first, suggestions.currencyColumn);
  editor.trigger("new-transaction", "editor.action.triggerSuggest", {});
}
