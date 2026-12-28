import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apolloClient from "@apollo/client/react";
import {
  createMockLazyQueryTuple,
  type MockLazyQueryTuple,
} from "@/test/apollo-test-utils";
import type { QueryShellQuery } from "@/graphql/definitions";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { BQL_QUERY_SNIPPETS } from "../../lib/bql-completion-snippets";

const mockNavigate = vi.fn();
const mockExecuteQuery = vi.fn();
let searchQuery: string | undefined;
const routeParams = vi.hoisted(() => ({
  ledgerOwner: "open_ledger",
  ledgerName: "example",
}));

const monacoHarness = vi.hoisted(() => ({
  commandHandler: null as null | (() => void),
  registeredKeybinding: null as null | number,
  editorValue: "select * from accounts",
  KeyModCtrlCmd: 2048,
  KeyCodeEnter: 3,
  // Holds the editor's mount, as the real wrapper does until Monaco's
  // stylesheet has loaded.
  mountGate: null as null | Promise<void>,
  options: null as null | Record<string, unknown>,
  completionProvider: null as null | CompletionProvider,
  trigger: null as null | ((...args: unknown[]) => void),
}));

type Position = { lineNumber: number; column: number };
type CompletionProvider = {
  provideCompletionItems: (
    model: ReturnType<typeof textModel>,
    position: Position,
  ) => {
    suggestions: Array<{
      label: string;
      filterText?: string;
      insertText: string;
      range: unknown;
    }>;
  };
};

/** The text-model calls a completion provider makes, over `text`. */
function textModel(text: string) {
  const lines = text.split("\n");
  return {
    getValue: () => text,
    getLineContent: (lineNumber: number) => lines[lineNumber - 1],
    getWordUntilPosition: ({ lineNumber, column }: Position) => {
      const word = /\w*$/.exec(lines[lineNumber - 1].slice(0, column - 1))![0];
      return { word, startColumn: column - word.length, endColumn: column };
    },
  };
}

vi.mock("@tanstack/react-router", () => ({
  // The page guards unsaved input with a router blocker (w3-routine/675).
  useBlocker: () => ({ status: "idle" }),
  useParams: () => ({
    ledgerOwner: routeParams.ledgerOwner,
    ledgerName: routeParams.ledgerName,
  }),
  useSearch: () => ({ query: searchQuery }),
  useNavigate: () => mockNavigate,
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@apollo/client/react", () => ({
  useLazyQuery: vi.fn(),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: { count?: number }) =>
      key === "bql.rowCount" ? `Rows: ${params?.count}` : key,
  }),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "example" }),
}));

const rootProfile = vi.hoisted(() => ({
  profile: null as null | { id: string },
}));

vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: rootProfile.profile }),
}));

const seenStorageKeys = vi.hoisted(() => [] as string[]);

vi.mock("@/common/hooks/use-local-storage-state", () => ({
  useLocalStorageState: (_key: string, initial: unknown) => {
    seenStorageKeys.push(_key);
    const [state, setState] = useState(initial);
    return [state, setState, vi.fn()];
  },
}));

vi.mock("@/common/analytics", () => ({
  track: vi.fn(),
}));

vi.mock("@/common/components/page-header", () => ({
  PageHeader: () => null,
}));

vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: ({ links }: { links: { label: string; to: string }[] }) => (
    <nav>
      {links.map(({ label, to }) => (
        <a key={to} href={to}>
          {label}
        </a>
      ))}
    </nav>
  ),
}));

vi.mock("@/features/bql/components/query-result-card", () => ({
  QueryResultCard: ({
    query,
    result,
    error,
  }: {
    query: string;
    result?: QueryShellQuery["queryShell"] | null;
    error?: Error;
  }) => {
    const tableRows = result?.table?.rows ?? [];
    const rows = tableRows.map((row) => row.join("|")).join(";");
    return (
      <div data-testid={`history-${query}`}>
        <span>{query}</span>
        {rows ? <span data-testid={`result-rows-${query}`}>{rows}</span> : null}
        {error ? <span role="alert">{error.message}</span> : null}
        <button type="button" data-testid={`export-${query}`}>
          Export {query}
        </button>
      </div>
    );
  },
}));

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    value,
    onChange,
    onMount,
    options,
  }: {
    value: string;
    options?: Record<string, unknown>;
    onChange?: (value: string | undefined) => void;
    onMount?: (
      editor: {
        getValue: () => string;
        addCommand: (keybinding: number, handler: () => void) => void;
        focus: () => void;
        onDidDispose: (handler: () => void) => void;
        trigger: (...args: unknown[]) => void;
      },
      monaco: {
        KeyMod: { CtrlCmd: number };
        KeyCode: { Enter: number };
        languages: {
          getLanguages: () => Array<{ id: string }>;
          register: () => void;
          setMonarchTokensProvider: () => void;
          setLanguageConfiguration: () => void;
          registerCompletionItemProvider: (
            language: string,
            provider: CompletionProvider,
          ) => { dispose: () => void };
          CompletionItemKind: { Snippet: number };
        };
      },
    ) => void;
  }) => {
    monacoHarness.options = options ?? null;
    const input = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
      const editor = {
        getValue: () => monacoHarness.editorValue,
        addCommand: (keybinding: number, handler: () => void) => {
          monacoHarness.registeredKeybinding = keybinding;
          monacoHarness.commandHandler = handler;
        },
        focus: () => input.current?.focus(),
        // Production disposes Monaco providers on editor dispose
        // (index.tsx). The mock must expose it or onMount throws.
        onDidDispose: vi.fn(),
        trigger: (...args: unknown[]) => monacoHarness.trigger?.(...args),
      };
      const monaco = {
        KeyMod: { CtrlCmd: monacoHarness.KeyModCtrlCmd },
        KeyCode: { Enter: monacoHarness.KeyCodeEnter },
        languages: {
          getLanguages: () => [],
          register: vi.fn(),
          setMonarchTokensProvider: vi.fn(),
          setLanguageConfiguration: vi.fn(),
          registerCompletionItemProvider: (
            _language: string,
            provider: CompletionProvider,
          ) => {
            monacoHarness.completionProvider = provider;
            return { dispose: vi.fn() };
          },
          CompletionItemKind: { Snippet: 27 },
        },
      };
      // Mount once, like the real Monaco editor, and never after unmount.
      let mounted = true;
      const mount = () => {
        if (mounted) onMount?.(editor, monaco);
      };
      if (monacoHarness.mountGate) void monacoHarness.mountGate.then(mount);
      else mount();
      return () => {
        mounted = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    return (
      <textarea
        ref={input}
        data-testid="bql-editor"
        aria-label="bql-editor"
        value={value}
        onChange={(event) => {
          monacoHarness.editorValue = event.target.value;
          onChange?.(event.target.value);
        }}
      />
    );
  },
}));

import LedgerQueryPage from "../index";

type QueryShellTuple = MockLazyQueryTuple<QueryShellQuery>;

function tableResult(
  rows: Array<Array<string | number>>,
): QueryShellQuery["queryShell"] {
  return {
    resultType: "table",
    table: {
      types: [{ name: "account", dtype: "str" }],
      rows,
    },
    chart: null,
    text: null,
    __typename: "QueryShellResult",
  };
}

function mockSuccessfulQuery(
  query: string,
  rows: Array<Array<string | number>>,
) {
  mockExecuteQuery.mockImplementation(async (options?: unknown) => {
    const variables = (
      options as { variables?: { query?: string } } | undefined
    )?.variables;
    expect(variables?.query).toBe(query);
    return {
      data: {
        queryShell: tableResult(rows),
      },
    };
  });
}

function renderPage() {
  const tuple: QueryShellTuple = createMockLazyQueryTuple(mockExecuteQuery, {
    data: undefined,
    loading: false,
    error: undefined,
  });
  vi.mocked(apolloClient.useLazyQuery).mockReturnValue(tuple as never);
  return render(<LedgerQueryPage />);
}

describe("LedgerQueryPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    searchQuery = undefined;
    routeParams.ledgerOwner = "open_ledger";
    routeParams.ledgerName = "example";
    monacoHarness.commandHandler = null;
    monacoHarness.registeredKeybinding = null;
    monacoHarness.editorValue = "select * from accounts";
    monacoHarness.mountGate = null;
    monacoHarness.options = null;
    monacoHarness.completionProvider = null;
    monacoHarness.trigger = vi.fn();
    seenStorageKeys.length = 0;
    rootProfile.profile = null;
    mockExecuteQuery.mockReset();
    mockExecuteQuery.mockResolvedValue({
      data: { queryShell: tableResult([["Assets:Cash"]]) },
    });
  });

  it("prints the current query as wrapping text in place of the editor", async () => {
    const { container } = renderPage();
    const editor = screen.getByTestId("bql-editor");
    const query = 'SELECT date, description\n  WHERE account ~ "Expenses:Food"';
    fireEvent.change(editor, { target: { value: query } });

    const printed = container.querySelector("pre")!;
    expect(printed).toBeInTheDocument();
    expect(printed.textContent).toBe(query);
    expect(printed).toHaveAttribute("dir", "ltr");
    const editorBox = editor.parentElement!;
    const rules = parseRules(
      await compileAppCss([...printed.classList, ...editorBox.classList]),
    );
    expect(rules.get("hidden") ?? "").toMatch(/display: none;/);
    expect(rules.get("print:block") ?? "").toMatch(
      /@media print\s*\{\s*display: block;/,
    );
    expect(rules.get("whitespace-pre-wrap") ?? "").toMatch(
      /white-space: pre-wrap;/,
    );
    expect(rules.get("wrap-anywhere") ?? "").toMatch(
      /overflow-wrap: anywhere;/,
    );
    expect(editorBox).toHaveClass("print:hidden");
    expect(rules.get("print:hidden") ?? "").toMatch(
      /@media print\s*\{\s*display: none;/,
    );
  });

  it("links to Smart Import with the navigation label", () => {
    renderPage();
    expect(
      screen.getByRole("link", { name: "common.smartImport" }),
    ).toHaveAttribute("href", "/ledger/open_ledger/example/import");
  });

  it("keys the query history by the signed-in user", () => {
    rootProfile.profile = { id: "qa-user-1" };
    renderPage();
    expect(seenStorageKeys).toContain("beancount-query-history.qa-user-1");
    expect(seenStorageKeys).not.toContain("beancount-query-history");
  });

  it("keeps a signed-out visitor's history in its own bucket", () => {
    renderPage();
    expect(seenStorageKeys).toContain("beancount-query-history:signed-out");
    expect(seenStorageKeys).not.toContain("beancount-query-history");
  });

  it("registers the Ctrl/Cmd+Enter shortcut", async () => {
    renderPage();

    await waitFor(() => {
      expect(monacoHarness.commandHandler).not.toBeNull();
    });

    expect(monacoHarness.registeredKeybinding).toBe(
      monacoHarness.KeyModCtrlCmd | monacoHarness.KeyCodeEnter,
    );
    expect(screen.getByText("bql.queryShortcutHint")).toBeInTheDocument();
  });

  it.each([
    {
      name: "success",
      response: { data: { queryShell: tableResult([["Assets:Cash"]]) } },
    },
    { name: "error", response: { error: new Error("Query was refused") } },
  ])(
    "hands focus back to Execute Query after $name",
    async ({ name, response }) => {
      const pending = Promise.withResolvers<typeof response>();
      mockExecuteQuery.mockReturnValue(pending.promise);
      renderPage();
      const user = userEvent.setup();
      const execute = screen.getByRole("button", { name: "bql.executeQuery" });
      execute.focus();
      await user.keyboard("{Enter}");
      expect(execute).toBeDisabled();
      // A browser blurs a button that becomes disabled. JSDOM keeps its focus.
      if (document.activeElement === execute) execute.blur();

      await act(async () => pending.resolve(response));

      expect(execute).toHaveFocus();
      const status = screen.getByRole("status");
      if (name === "error") {
        expect(status).toBeEmptyDOMElement();
        expect(screen.getByRole("alert")).toHaveTextContent(
          "Query was refused",
        );
      } else {
        expect(status).toHaveTextContent(/^Rows: 1$/);
      }
    },
  );

  it("announces the same shortcut result again while keeping focus in the editor", async () => {
    mockSuccessfulQuery("select narration limit 3", [
      ["One"],
      ["Two"],
      ["Three"],
    ]);
    renderPage();
    const editor = screen.getByTestId("bql-editor");
    fireEvent.change(editor, { target: { value: "select narration limit 3" } });
    editor.focus();

    await act(async () => monacoHarness.commandHandler?.());
    const region = screen.getByRole("status");
    expect(region).toHaveTextContent(/^Rows: 3$/);
    expect(editor).toHaveFocus();
    const first = region.firstElementChild;
    expect(first).not.toBeNull();

    await act(async () => monacoHarness.commandHandler?.());
    expect(screen.getByRole("status")).toBe(region);
    expect(region).toHaveTextContent(/^Rows: 3$/);
    expect(region.firstElementChild).not.toBe(first);
    expect(editor).toHaveFocus();
  });

  it("leaves the status empty after a bookmarked query runs on load", async () => {
    searchQuery = "select account limit 1";
    mockSuccessfulQuery(searchQuery, [["Assets:Cash"]]);
    renderPage();
    await screen.findByText("Assets:Cash");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("announces both explicit query results when the shortcut runs overlap", async () => {
    const first = Promise.withResolvers<{ data: QueryShellQuery }>();
    const second = Promise.withResolvers<{ data: QueryShellQuery }>();
    mockExecuteQuery
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    renderPage();
    const editor = screen.getByTestId("bql-editor");
    await act(async () => monacoHarness.commandHandler?.());
    fireEvent.change(editor, { target: { value: "select account limit 2" } });
    await act(async () => monacoHarness.commandHandler?.());

    await act(async () => {
      first.resolve({ data: { queryShell: tableResult([["Assets:Cash"]]) } });
      second.resolve({
        data: { queryShell: tableResult([["Assets:Cash"], ["Assets:Bank"]]) },
      });
    });

    const status = screen.getByRole("status");
    expect(status).toHaveAttribute("aria-atomic", "false");
    expect(
      Array.from(status.children, (message) => message.textContent),
    ).toEqual(["Rows: 1", "Rows: 2"]);
  });

  it.each([
    { data: { queryShell: tableResult([]) }, message: "Rows: 0" },
    {
      data: {
        queryShell: {
          resultType: "text",
          text: { contents: "Stored queries" },
        },
      },
      message: "bql.textResultStatus",
    },
    { data: { queryShell: null }, message: "bql.emptyResultStatus" },
  ])("announces $message for an explicit run", async ({ data, message }) => {
    mockExecuteQuery.mockResolvedValue({ data });
    renderPage();
    const execute = screen.getByRole("button", { name: "bql.executeQuery" });
    await act(async () => fireEvent.click(execute));
    expect(screen.getByRole("status")).toHaveTextContent(message);
  });

  it("executes the current editor text from the keyboard shortcut after edits", async () => {
    mockSuccessfulQuery("select account limit 2", [
      ["Assets:Cash"],
      ["Assets:Bank"],
    ]);
    renderPage();

    await waitFor(() => {
      expect(monacoHarness.commandHandler).not.toBeNull();
    });

    const editor = screen.getByTestId("bql-editor");
    fireEvent.change(editor, {
      target: { value: "select account limit 2" },
    });

    await act(async () => {
      monacoHarness.commandHandler?.();
    });

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });

    expect(mockExecuteQuery).toHaveBeenCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        query: "select account limit 2",
      },
    });
    expect(mockNavigate).toHaveBeenCalledWith({
      to: ".",
      search: { query: "select account limit 2" },
      replace: true,
      ignoreBlocker: true,
    });
  });

  it("keeps using the latest editor text across successive shortcut runs", async () => {
    renderPage();

    await waitFor(() => {
      expect(monacoHarness.commandHandler).not.toBeNull();
    });

    const editor = screen.getByTestId("bql-editor");

    mockSuccessfulQuery("select account limit 2", [["Assets:Cash"]]);
    fireEvent.change(editor, {
      target: { value: "select account limit 2" },
    });
    await act(async () => {
      monacoHarness.commandHandler?.();
    });
    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });

    mockSuccessfulQuery("select account limit 3", [
      ["Assets:Cash"],
      ["Assets:Bank"],
      ["Liabilities:Credit"],
    ]);
    fireEvent.change(editor, {
      target: { value: "select account limit 3" },
    });
    await act(async () => {
      monacoHarness.commandHandler?.();
    });

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(2);
    });
    expect(mockExecuteQuery).toHaveBeenLastCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        query: "select account limit 3",
      },
    });
  });

  it("executes the same current text from the button", async () => {
    mockSuccessfulQuery("select account limit 2", [
      ["Assets:Cash"],
      ["Assets:Bank"],
    ]);
    renderPage();

    const editor = screen.getByTestId("bql-editor");
    fireEvent.change(editor, {
      target: { value: "select account limit 2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "bql.executeQuery" }));

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });
    expect(mockExecuteQuery).toHaveBeenCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        query: "select account limit 2",
      },
    });
  });

  it("runs the editor's model from the button when React has not caught up (w4/1004)", async () => {
    renderPage();
    await waitFor(() => {
      expect(monacoHarness.commandHandler).not.toBeNull();
    });
    const editor = screen.getByTestId("bql-editor");
    const button = screen.getByRole("button", { name: "bql.executeQuery" });

    mockSuccessfulQuery("select 'n-1' as label limit 1", [["n-1"]]);
    fireEvent.change(editor, {
      target: { value: "select 'n-1' as label limit 1" },
    });
    fireEvent.click(button);
    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });

    // A paste reaches Monaco's model; its change event has not re-rendered
    // the page before Enter activates the button.
    mockSuccessfulQuery("select 'n-2' as label limit 1", [["n-2"]]);
    monacoHarness.editorValue = "  select 'n-2' as label limit 1 ";
    fireEvent.click(button);

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(2);
    });
    expect(mockExecuteQuery).toHaveBeenLastCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        query: "select 'n-2' as label limit 1",
      },
    });
    expect(mockNavigate).toHaveBeenLastCalledWith({
      to: ".",
      search: { query: "select 'n-2' as label limit 1" },
      replace: true,
      ignoreBlocker: true,
    });
    // History and the editor follow the text that ran.
    expect(
      await screen.findByTestId("result-rows-select 'n-2' as label limit 1"),
    ).toHaveTextContent("n-2");
    expect(editor).toHaveValue("  select 'n-2' as label limit 1 ");
  });

  it("treats empty editor text as a no-op for shortcut and button", async () => {
    renderPage();

    await waitFor(() => {
      expect(monacoHarness.commandHandler).not.toBeNull();
    });

    const editor = screen.getByTestId("bql-editor");
    fireEvent.change(editor, { target: { value: "   " } });

    expect(
      screen.getByRole("button", { name: "bql.executeQuery" }),
    ).toBeDisabled();

    await act(async () => {
      monacoHarness.commandHandler?.();
    });

    expect(mockExecuteQuery).not.toHaveBeenCalled();
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it("restores editor text and executes from a bookmarked URL query", async () => {
    searchQuery = "select account limit 2";
    mockSuccessfulQuery("select account limit 2", [
      ["Assets:Cash"],
      ["Assets:Bank"],
    ]);

    renderPage();

    expect(screen.getByTestId("bql-editor")).toHaveValue(
      "select account limit 2",
    );

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });
    expect(mockExecuteQuery).toHaveBeenCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        query: "select account limit 2",
      },
    });

    await waitFor(() => {
      expect(
        screen.getByTestId("history-select account limit 2"),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("export-select account limit 2"),
      ).toHaveTextContent("Export select account limit 2");
    });
  });

  it("does not duplicate execution when submit updates the URL", async () => {
    mockSuccessfulQuery("select account limit 2", [["Assets:Cash"]]);
    const { rerender } = renderPage();

    const editor = screen.getByTestId("bql-editor");
    fireEvent.change(editor, {
      target: { value: "select account limit 2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "bql.executeQuery" }));

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    });

    searchQuery = "select account limit 2";
    rerender(<LedgerQueryPage />);

    await act(async () => {
      await Promise.resolve();
    });

    expect(mockExecuteQuery).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("bql-editor")).toHaveValue(
      "select account limit 2",
    );
  });

  it("updates the editor when the URL query changes externally", async () => {
    mockSuccessfulQuery("select account limit 2", [["Assets:Cash"]]);
    const { rerender } = renderPage();

    await waitFor(() => {
      expect(monacoHarness.commandHandler).not.toBeNull();
    });

    expect(screen.getByTestId("bql-editor")).toHaveValue(
      "select * from accounts",
    );

    searchQuery = "select account limit 2";
    mockSuccessfulQuery("select account limit 2", [
      ["Assets:Cash"],
      ["Assets:Bank"],
    ]);
    rerender(<LedgerQueryPage />);

    await waitFor(() => {
      expect(screen.getByTestId("bql-editor")).toHaveValue(
        "select account limit 2",
      );
      expect(mockExecuteQuery).toHaveBeenCalledWith({
        variables: {
          ledgerId: "open_ledger/example",
          query: "select account limit 2",
        },
      });
    });
  });

  it("preserves an in-progress draft across unrelated rerenders", async () => {
    const { rerender } = renderPage();

    const editor = screen.getByTestId("bql-editor");
    fireEvent.change(editor, {
      target: { value: "select account limit 9" },
    });

    expect(editor).toHaveValue("select account limit 9");

    rerender(<LedgerQueryPage />);

    expect(screen.getByTestId("bql-editor")).toHaveValue(
      "select account limit 9",
    );
    expect(mockExecuteQuery).not.toHaveBeenCalled();
  });

  it("recovers from an invalid query and keeps history tied to each executed query", async () => {
    renderPage();

    const editor = screen.getByTestId("bql-editor");

    mockExecuteQuery.mockResolvedValueOnce({
      data: null,
      error: new Error("Invalid BQL"),
    });
    fireEvent.change(editor, { target: { value: "select from" } });
    fireEvent.click(screen.getByRole("button", { name: "bql.executeQuery" }));

    await waitFor(() => {
      expect(screen.getByRole("alert")).toHaveTextContent("Invalid BQL");
      expect(screen.getByTestId("history-select from")).toBeInTheDocument();
    });

    mockSuccessfulQuery("select account limit 2", [
      ["Assets:Cash"],
      ["Assets:Bank"],
    ]);
    fireEvent.change(editor, {
      target: { value: "select account limit 2" },
    });
    fireEvent.click(screen.getByRole("button", { name: "bql.executeQuery" }));

    await waitFor(() => {
      expect(
        screen.getByTestId("history-select account limit 2"),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId("export-select account limit 2"),
      ).toHaveTextContent("Export select account limit 2");
      expect(screen.getByTestId("history-select from")).toBeInTheDocument();
    });
  });

  it("re-executes the retained URL query for a new ledger and drops prior rows", async () => {
    const query = "SELECT account FROM accounts ORDER BY account LIMIT 1000";
    searchQuery = query;

    mockExecuteQuery.mockImplementation(async (options?: unknown) => {
      const variables = (
        options as
          | { variables?: { query?: string; ledgerId?: string } }
          | undefined
      )?.variables;
      expect(variables?.query).toBe(query);
      if (variables?.ledgerId === "open_ledger/example") {
        return {
          data: {
            queryShell: tableResult([["Assets:US:BofA"]]),
          },
        };
      }
      return {
        data: {
          queryShell: tableResult([["Assets:Current:Cash"]]),
        },
      };
    });

    const { rerender } = renderPage();

    await waitFor(() => {
      expect(screen.getByTestId(`result-rows-${query}`)).toHaveTextContent(
        "Assets:US:BofA",
      );
    });
    expect(mockExecuteQuery).toHaveBeenCalledWith({
      variables: {
        ledgerId: "open_ledger/example",
        query,
      },
    });

    routeParams.ledgerName = "minimax";
    rerender(<LedgerQueryPage />);

    await waitFor(() => {
      expect(screen.getByTestId(`result-rows-${query}`)).toHaveTextContent(
        "Assets:Current:Cash",
      );
    });
    expect(mockExecuteQuery).toHaveBeenCalledWith({
      variables: {
        ledgerId: "open_ledger/minimax",
        query,
      },
    });
    expect(screen.queryByText("Assets:US:BofA")).not.toBeInTheDocument();
  });

  it("ignores a late result from the previous ledger after a switch", async () => {
    const query = "select account limit 1";
    searchQuery = query;

    let resolveExample!: (value: unknown) => void;
    const examplePromise = new Promise((resolve) => {
      resolveExample = resolve;
    });

    mockExecuteQuery.mockImplementation(async (options?: unknown) => {
      const variables = (
        options as
          | { variables?: { query?: string; ledgerId?: string } }
          | undefined
      )?.variables;
      if (variables?.ledgerId === "open_ledger/example") {
        await examplePromise;
        return {
          data: {
            queryShell: tableResult([["Assets:US:BofA"]]),
          },
        };
      }
      return {
        data: {
          queryShell: tableResult([["Assets:Current:Cash"]]),
        },
      };
    });

    const { rerender } = renderPage();

    await waitFor(() => {
      expect(mockExecuteQuery).toHaveBeenCalledWith({
        variables: {
          ledgerId: "open_ledger/example",
          query,
        },
      });
    });

    routeParams.ledgerName = "minimax";
    rerender(<LedgerQueryPage />);

    await waitFor(() => {
      expect(screen.getByTestId(`result-rows-${query}`)).toHaveTextContent(
        "Assets:Current:Cash",
      );
    });

    await act(async () => {
      resolveExample(undefined);
    });

    expect(screen.getByTestId(`result-rows-${query}`)).toHaveTextContent(
      "Assets:Current:Cash",
    );
    expect(screen.queryByText("Assets:US:BofA")).not.toBeInTheDocument();
  });

  describe("the editor keeps what the reader types (w5/1324, w5/1325)", () => {
    /** Suggestions with the cursor at the end of `text`. */
    async function suggestionsFor(text: string) {
      await waitFor(() => {
        expect(monacoHarness.completionProvider).not.toBeNull();
      });
      const lines = text.split("\n");
      return monacoHarness.completionProvider!.provideCompletionItems(
        textModel(text),
        { lineNumber: lines.length, column: lines.at(-1)!.length + 1 },
      ).suggestions;
    }

    it("opens a typed-into suggestion list with no row chosen, so Enter adds a line", () => {
      renderPage();
      expect(monacoHarness.options).toMatchObject({
        suggest: { selectionMode: "never" },
      });
    });

    it("lets Tab and Shift+Tab leave the editor instead of indenting", () => {
      renderPage();
      expect(monacoHarness.options).toMatchObject({ tabFocusMode: true });
    });

    it("offers whole queries for an empty editor and a first word", async () => {
      renderPage();
      const labels = BQL_QUERY_SNIPPETS.map((snippet) => snippet.label);
      expect((await suggestionsFor("")).map((s) => s.label)).toEqual(labels);
      const typed = await suggestionsFor("sel");
      expect(typed.map((s) => s.label)).toEqual(labels);
      // A chosen one replaces the word typed, and only that word.
      expect(typed[0]).toMatchObject({
        insertText: "select * from accounts",
        range: {
          startLineNumber: 1,
          endLineNumber: 1,
          startColumn: 1,
          endColumn: 4,
        },
      });
    });

    it("offers none on a later line of a query under way", async () => {
      renderPage();
      expect(
        await suggestionsFor("SELECT account, sum(position)\nFROM"),
      ).toEqual([]);
      expect(
        await suggestionsFor("SELECT account, sum(position)\naccount"),
      ).toEqual([]);
    });

    it("closes a list with no row chosen on Tab, so focus does not stop on it", () => {
      renderPage();
      const editor = screen.getByTestId("bql-editor");
      // Monaco renders its suggestion list inside the editor.
      const list = document.createElement("div");
      list.className = "suggest-widget visible";
      list.innerHTML =
        '<div class="monaco-list-row">select * from accounts</div>';
      editor.after(list);

      fireEvent.keyDown(editor, { key: "Tab" });
      expect(monacoHarness.trigger).toHaveBeenCalledWith(
        "keyboard",
        "hideSuggestWidget",
        null,
      );

      // A chosen row keeps Tab, which inserts it.
      vi.mocked(monacoHarness.trigger!).mockClear();
      list.firstElementChild!.classList.add("focused");
      fireEvent.keyDown(editor, { key: "Tab" });
      expect(monacoHarness.trigger).not.toHaveBeenCalled();

      // With no list open, Tab is left to the browser.
      list.remove();
      fireEvent.keyDown(editor, { key: "Tab" });
      expect(monacoHarness.trigger).not.toHaveBeenCalled();
    });

    it("matches them on text with no space, so a second word closes the list", async () => {
      renderPage();
      for (const suggestion of await suggestionsFor("")) {
        expect(suggestion.filterText).toMatch(/^select_from_[a-z]+$/);
      }
    });
  });

  describe("editor focus when Monaco finishes loading (w4/974)", () => {
    function holdEditor() {
      let release!: () => void;
      monacoHarness.mountGate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return async () => {
        release();
        await act(async () => {
          await monacoHarness.mountGate;
        });
      };
    }

    it("focuses the editor on an untouched load", async () => {
      const release = holdEditor();
      renderPage();
      await release();
      expect(screen.getByTestId("bql-editor")).toHaveFocus();
    });

    it("leaves focus where the reader already moved it", async () => {
      searchQuery = "select account limit 2";
      mockSuccessfulQuery("select account limit 2", [["Assets:Cash"]]);
      const release = holdEditor();
      renderPage();
      const run = await screen.findByRole("button", {
        name: "bql.executeQuery",
      });
      // The bookmarked URL auto-runs on mount and disables Run while the
      // query is in flight. focus() on a disabled button is a silent no-op,
      // so without this wait the late mount sees body focus and steals it.
      await waitFor(() => {
        expect(run).toBeEnabled();
      });
      run.focus();
      expect(run).toHaveFocus();

      await release();
      expect(run).toHaveFocus();
      expect(screen.getByTestId("bql-editor")).not.toHaveFocus();
    });

    it("does nothing when the page leaves before the editor is ready", async () => {
      const release = holdEditor();
      const view = renderPage();
      view.unmount();
      await release();
      expect(document.body).toHaveFocus();
    });
  });
});
