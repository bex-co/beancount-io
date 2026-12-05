import type * as monaco from "monaco-editor";
import { describe, expect, it, vi } from "vitest";
import {
  attachBeancountSuggestions,
  beancountCompletions,
  insertTransaction,
  type BeancountSuggestions,
} from "../monaco-beancount-completion";

const monacoStub = {
  languages: {
    CompletionItemKind: {
      Keyword: 1,
      Snippet: 2,
      Value: 3,
      Reference: 4,
      Field: 5,
      Unit: 6,
      Text: 7,
    },
    CompletionItemInsertTextRule: { InsertAsSnippet: 4 },
  },
} as unknown as typeof monaco;

/** A model over `text`, the caret where `|` is. */
function setup(
  marked: string,
  ledger: Partial<Record<string, string[] | Error>> = {},
) {
  const before = marked.slice(0, marked.indexOf("|")).split("\n");
  const position = {
    lineNumber: before.length,
    column: before.at(-1)!.length + 1,
  };
  const lines = marked.replace("|", "").split("\n");
  const model = {
    uri: { toString: () => "inmemory://1" },
    getValue: () => lines.join("\n"),
    getLineCount: () => lines.length,
    getLineContent: (line: number) => lines[line - 1]!,
    getLineMaxColumn: (line: number) => lines[line - 1]!.length + 1,
  } as unknown as monaco.editor.ITextModel;
  const load = vi.fn(async (names: string) => {
    const found = ledger[names] ?? [];
    if (found instanceof Error) throw found;
    return found;
  });
  const suggestions: BeancountSuggestions = {
    load,
    today: () => "2026-11-30",
    newTransactionLabel: "New Transaction",
  };
  const insert = vi.fn();
  const setSelection = vi.fn();
  const editor = {
    getModel: () => model,
    getPosition: () => position,
    setSelection,
    focus: vi.fn(),
    trigger: vi.fn(),
    revealLinesInCenterIfOutsideViewport: vi.fn(),
    getContribution: () => ({ insert }),
    createDecorationsCollection: () => ({ clear: vi.fn(), getRange: vi.fn() }),
    onDidChangeModel: () => ({ dispose: vi.fn() }),
    onDidDispose: () => ({ dispose: vi.fn() }),
    onDidChangeCursorPosition: () => ({ dispose: vi.fn() }),
  } as unknown as monaco.editor.IStandaloneCodeEditor;
  return { model, position, editor, suggestions, load, insert, setSelection };
}

async function complete(
  marked: string,
  ledger: Parameters<typeof setup>[1] = {},
  limit?: number,
) {
  const context = setup(marked, ledger);
  attachBeancountSuggestions(context.editor, {
    ...context.suggestions,
    limit,
  });
  const { suggestions, incomplete } = await beancountCompletions(
    monacoStub,
    context.model,
    context.position,
  );
  return { ...context, items: suggestions, incomplete };
}

describe("beancountCompletions", () => {
  it("offers nothing in an editor with no ledger attached", async () => {
    const { model, position } = setup("  groc|");
    expect(await beancountCompletions(monacoStub, model, position)).toEqual({
      suggestions: [],
    });
  });

  it("offers accounts and replaces the whole typed name, colons included", async () => {
    const { items, load } = await complete("  Expenses:Fo|od  1 USD", {
      account: ["Assets:Cash", "Expenses:Food"],
    });
    expect(load.mock.calls).toEqual([["account"]]);
    expect(items.map((item) => item.label)).toEqual([
      "Assets:Cash",
      "Expenses:Food",
    ]);
    expect(items[0]!.range).toEqual({
      insert: {
        startLineNumber: 1,
        endLineNumber: 1,
        startColumn: 3,
        endColumn: 14,
      },
      replace: {
        startLineNumber: 1,
        endLineNumber: 1,
        startColumn: 3,
        endColumn: 16,
      },
    });
  });

  it("still offers the file's own names when the ledger cannot be read", async () => {
    const { items } = await complete(
      '2026-01-01 * "Shop" "Food"\n  Expenses:Food  1 USD\n  |',
      { account: new Error("offline") },
    );
    expect(items.map((item) => item.label)).toEqual(["Expenses:Food"]);
  });

  it("lists a few on touch, yet finds any of the rest as more is typed", async () => {
    const payee = ["Amazon", "Comcast", "Netflix", "Shell", "Whole Foods"];
    const labels = (items: { label: unknown }[]) =>
      items.map((item) => item.label);

    const first = await complete('2026-11-30 * "|"', { payee }, 2);
    expect(labels(first.items)).toEqual(["Amazon", "Comcast"]);
    expect(first.incomplete).toBe(true);

    const typed = await complete('2026-11-30 * "foo|"', { payee }, 2);
    expect(labels(typed.items)).toEqual(["Whole Foods"]);
    expect(typed.incomplete).toBe(false);

    // With a mouse, all of them: Monaco searches the list itself.
    const all = await complete('2026-11-30 * "foo|"', { payee });
    expect(all.items).toHaveLength(5);
    expect(all.incomplete).toBe(false);
  });

  it("escapes a payee and skips one no single line can hold", async () => {
    const { items } = await complete('2026-11-30 * "|"', {
      payee: ['The "Shop"', "two\nlines"],
    });
    expect(items.map((item) => [item.label, item.insertText])).toEqual([
      ['The "Shop"', 'The \\"Shop\\"'],
    ]);
  });

  it("starts a transaction today in the file's usual currency", async () => {
    const { items, load } = await complete(
      "2026-01-01 open Assets:Cash\n  Assets:Cash  1 EUR\ntx|",
      { currency: ["USD"] },
    );
    expect(load).not.toHaveBeenCalled();
    expect(items[0]).toMatchObject({
      label: { label: "txn", detail: "  New Transaction" },
      insertText: expect.stringMatching(/^2026-11-30 \* [\s\S]* EUR\n/),
    });
  });
});

describe("insertTransaction", () => {
  const template = '2026-11-30 * "$1" "$2"\n  $3  $4 USD\n  $5\n$0';
  const entry = '2026-01-01 * "Shop"\n  Expenses:Food  1 USD\n  Assets:Cash';

  it.each([
    ["after the last entry", `${entry}\n|`, 3],
    ["in place of several blank lines", `${entry}\n\n  \n|`, 3],
    ["at an end without a newline", `${entry}|`, 3],
    ["wherever the caret is", `|${entry}\n\n${entry}\n`, 7],
  ])("starts one %s, one blank line apart", async (_where, marked, last) => {
    const { editor, model, suggestions, insert, setSelection } = setup(marked, {
      currency: ["USD"],
    });
    await insertTransaction(editor, suggestions);
    expect(setSelection).toHaveBeenCalledWith({
      startLineNumber: last,
      startColumn: "  Assets:Cash".length + 1,
      endLineNumber: model.getLineCount(),
      endColumn: model.getLineMaxColumn(model.getLineCount()),
    });
    // Not indented like the posting it follows.
    expect(insert).toHaveBeenCalledWith(`\n\n${template}`, {
      adjustWhitespace: false,
    });
    expect(editor.focus).toHaveBeenCalled();
  });

  it("starts an empty file's first one on its first line", async () => {
    const { editor, suggestions, insert, setSelection } = setup("  |", {
      currency: ["USD"],
    });
    await insertTransaction(editor, suggestions);
    // A blank line's stray spaces would indent the date.
    expect(setSelection).toHaveBeenCalledWith(
      expect.objectContaining({ startColumn: 1, endColumn: 3 }),
    );
    expect(insert).toHaveBeenCalledWith(template, expect.anything());
  });
});
