import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apolloClient from "@apollo/client/react";
import {
  createMockLazyQueryTuple,
  type MockLazyQueryTuple,
} from "@/test/apollo-test-utils";
import type { QueryShellQuery } from "@/graphql/definitions";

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
}));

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
    t: (key: string) => key,
  }),
}));

vi.mock("@/common/hooks/use-theme", () => ({
  useIsDarkTheme: () => false,
}));

vi.mock("@/common/hooks/use-ledger", () => ({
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
  RelatedLinks: () => null,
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
  }: {
    value: string;
    onChange?: (value: string | undefined) => void;
    onMount?: (
      editor: {
        getValue: () => string;
        addCommand: (keybinding: number, handler: () => void) => void;
        focus: () => void;
        onDidDispose: (handler: () => void) => void;
      },
      monaco: {
        KeyMod: { CtrlCmd: number };
        KeyCode: { Enter: number };
        languages: {
          getLanguages: () => Array<{ id: string }>;
          register: () => void;
          setMonarchTokensProvider: () => void;
          setLanguageConfiguration: () => void;
          registerCompletionItemProvider: () => void;
          CompletionItemKind: { Snippet: number };
        };
      },
    ) => void;
  }) => {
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
      };
      const monaco = {
        KeyMod: { CtrlCmd: monacoHarness.KeyModCtrlCmd },
        KeyCode: { Enter: monacoHarness.KeyCodeEnter },
        languages: {
          getLanguages: () => [],
          register: vi.fn(),
          setMonarchTokensProvider: vi.fn(),
          setLanguageConfiguration: vi.fn(),
          registerCompletionItemProvider: vi.fn(),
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
    seenStorageKeys.length = 0;
    rootProfile.profile = null;
    mockExecuteQuery.mockReset();
    mockExecuteQuery.mockResolvedValue({
      data: { queryShell: tableResult([["Assets:Cash"]]) },
    });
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
