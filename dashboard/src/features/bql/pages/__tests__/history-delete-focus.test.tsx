import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

let seededHistory: string[] = [];

vi.mock("@tanstack/react-router", () => ({
  // The page guards unsaved input with a router blocker (w3-routine/675).
  useBlocker: () => ({ status: "idle" }),
  useParams: () => ({ ledgerOwner: "open_ledger", ledgerName: "example" }),
  useSearch: () => ({ query: undefined }),
  useNavigate: () => vi.fn(),
  ClientOnly: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));
vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "example" }),
}));

vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: null }),
}));
vi.mock("@/common/hooks/use-local-storage-state", () => ({
  useLocalStorageState: () => {
    const [state, setState] = useState(seededHistory);
    return [state, setState, vi.fn()];
  },
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/page-header", () => ({ PageHeader: () => null }));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => <a href="#journal">Journal</a>,
}));
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    value,
    onMount,
  }: {
    value: string;
    onMount?: (editor: unknown, monaco: unknown) => void;
  }) => {
    const input = useRef<HTMLTextAreaElement>(null);
    useEffect(() => {
      onMount?.(
        {
          getValue: () => input.current?.value ?? "",
          addCommand: vi.fn(),
          focus: () => input.current?.focus(),
          onDidDispose: vi.fn(),
        },
        {
          KeyMod: { CtrlCmd: 2048 },
          KeyCode: { Enter: 3 },
          languages: {
            getLanguages: () => [],
            register: vi.fn(),
            setMonarchTokensProvider: vi.fn(),
            setLanguageConfiguration: vi.fn(),
            registerCompletionItemProvider: vi.fn(),
            CompletionItemKind: { Snippet: 27 },
          },
        },
      );
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    return (
      <textarea ref={input} aria-label="bql-editor" value={value} readOnly />
    );
  },
}));

import LedgerQueryPage from "../index";
import { track } from "@/common/analytics";

const query = (label: string) =>
  `SELECT 'qa-20261022-history-${label}' AS label LIMIT 1`;
const [A, B, C] = ["A", "B", "C"].map(query);

type Reply = "ok" | "fail" | "hold";

/**
 * A QueryShell that answers each query with its label and counts runs.
 * `reply` decides each run (default: answer at once); a held run waits for
 * `release`.
 */
function shellClient(reply: (text: string, run: number) => Reply = () => "ok") {
  const runs: string[] = [];
  const held: ((ok: boolean) => void)[] = [];
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const text = String(operation.variables.query);
          runs.push(text);
          const answer = (ok: boolean) => {
            if (!ok) return observer.error(new TypeError("Failed to fetch"));
            observer.next({
              data: {
                queryShell: {
                  __typename: "QueryShellResult",
                  resultType: "table",
                  table: {
                    __typename: "QueryTable",
                    types: [
                      {
                        __typename: "QueryColumn",
                        name: "label",
                        dtype: "str",
                      },
                    ],
                    rows: [[text.match(/history-(\w)/)?.[1] ?? "accounts"]],
                    t: null,
                  },
                  text: null,
                  chart: null,
                },
              },
            });
            observer.complete();
          };
          const decision = reply(text, runs.length);
          if (decision === "hold") held.push(answer);
          else answer(decision === "ok");
        }),
    ),
  });
  return {
    client,
    runs,
    /** Settles every held run (Apollo may send one execution twice). */
    release: (ok: boolean) =>
      act(() => held.splice(0).forEach((answer) => answer(ok))),
  };
}

function renderPage(reply?: (text: string, run: number) => Reply) {
  const { client, runs, release } = shellClient(reply);
  render(
    <ApolloProvider client={client}>
      <LedgerQueryPage />
    </ApolloProvider>,
  );
  return { runs, release };
}

/** The history card whose summary shows this query. */
const card = (text: string) =>
  screen.getByText(text, { selector: "summary pre" }).closest("details")!
    .parentElement!;
const summary = (text: string) =>
  within(card(text)).getByText(text, { selector: "pre" }).closest("summary")!;
const deleteButton = (text: string) =>
  within(card(text)).getByRole("button", { name: "bql.deleteQuery" });
const shown = () =>
  Array.from(document.querySelectorAll("summary pre")).map(
    (pre) => pre.textContent,
  );

/** Deleting a history card leaves focus on a query control (w4/988). */
describe("BQL history deletion focus", () => {
  beforeEach(() => {
    seededHistory = [C, B, A];
  });

  it("moves to the card that takes the deleted one's place, then the one before, then the editor", async () => {
    const user = userEvent.setup();
    const { runs } = renderPage();
    // The newest card opens and reads its result.
    await waitFor(() => expect(runs).toEqual([C.trim()]));
    const openC = card(C).querySelector("details")!;
    await waitFor(() => expect(openC.open).toBe(true));

    deleteButton(B).focus();
    await user.keyboard("{Enter}");
    expect(shown()).toEqual([C, A]);
    expect(summary(A)).toHaveFocus();
    // The remaining cards keep their nodes and state.
    expect(card(C).querySelector("details")).toBe(openC);
    expect(openC.open).toBe(true);

    // The last card: the one before it.
    deleteButton(A).focus();
    await user.keyboard("{Enter}");
    expect(shown()).toEqual([C]);
    expect(summary(C)).toHaveFocus();

    // The only card: back to the editor, its draft untouched.
    const editor = screen.getByRole("textbox", { name: "bql-editor" });
    const draft = (editor as HTMLTextAreaElement).value;
    await new Promise((r) => setTimeout(r, 200));
    if (runs.length !== 1)
      throw new Error(
        "RUNS0 " + JSON.stringify(runs.map((x) => x.slice(20, 50))),
      );
    deleteButton(C).focus();
    await user.keyboard("{Enter}");
    expect(shown()).toEqual([]);
    expect(editor).toHaveFocus();
    expect(editor).toHaveValue(draft);
    // Deleting ran nothing.
    expect(runs).toEqual([C.trim()]);
  });

  it("moves to the next card when the first is deleted", async () => {
    const user = userEvent.setup();
    renderPage();
    deleteButton(C).focus();
    await user.keyboard("{Enter}");
    expect(shown()).toEqual([B, A]);
    expect(summary(B)).toHaveFocus();
  });
});

/** Deleting a card leaves the others' disclosure choices alone (w4/994). */
describe("BQL history deletion keeps collapsed cards closed", () => {
  const details = (text: string) =>
    card(text).querySelector("details") as HTMLDetailsElement;

  beforeEach(() => {
    seededHistory = [C, B, A];
  });

  it("keeps a collapsed card closed when it moves to the top", async () => {
    const user = userEvent.setup();
    const { runs } = renderPage();
    await waitFor(() => expect(details(C).open).toBe(true));
    const nodeA = details(A);
    // A and B were never opened; C is the open one.
    expect(nodeA.open).toBe(false);
    expect(details(B).open).toBe(false);

    deleteButton(B).focus();
    await user.keyboard("{Enter}");
    expect(details(C).open).toBe(true);
    expect(details(A)).toBe(nodeA);
    expect(nodeA.open).toBe(false);

    deleteButton(C).focus();
    await user.keyboard("{Enter}");
    expect(shown()).toEqual([A]);
    expect(details(A)).toBe(nodeA);
    expect(nodeA.open).toBe(false);
    expect(runs).toEqual([C]);
  });

  it("still opens a card that moves to the top because its query ran", async () => {
    const DEFAULT = "select * from accounts";
    seededHistory = [C, DEFAULT];
    const user = userEvent.setup();
    const { runs } = renderPage();
    await waitFor(() => expect(details(C).open).toBe(true));
    const rerun = details(DEFAULT);
    expect(rerun.open).toBe(false);

    // Execute the editor's query, which is the collapsed second card.
    await user.click(screen.getByRole("button", { name: "bql.executeQuery" }));
    await waitFor(() => expect(runs).toEqual([C, DEFAULT]));
    expect(shown()).toEqual([DEFAULT, C]);
    expect(details(DEFAULT)).toBe(rerun);
    await waitFor(() => expect(rerun.open).toBe(true));
  });
});

/** A failed history card retries its own query, not the editor's (w4/995). */
describe("BQL history card retry", () => {
  beforeEach(() => {
    seededHistory = [A];
  });

  it("re-runs only that card's query, keeping the editor draft", async () => {
    const user = userEvent.setup();
    const executions = () => vi.mocked(track).mock.calls.length;
    // A's first read fails; its retries are held until the test settles them.
    const { runs, release } = renderPage((_text, run) =>
      run === 1 ? "fail" : "hold",
    );
    const retry = await within(card(A)).findByRole("button", {
      name: "common.tryAgain",
    });
    const editor = screen.getByRole("textbox", { name: "bql-editor" });
    const draft = (editor as HTMLTextAreaElement).value;
    const before = executions();

    retry.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(executions()).toBe(before + 1));
    expect(retry).toBeDisabled();
    await user.keyboard("{Enter}");
    expect(executions()).toBe(before + 1);
    // The browser drops focus from the control it disabled; jsdom keeps it.
    const away = document.createElement("button");
    document.body.appendChild(away);
    away.focus();
    away.remove();

    await release(false);
    await waitFor(() => expect(retry).toHaveFocus());
    expect(within(card(A)).getByRole("alert")).toBeInTheDocument();

    await user.keyboard("{Enter}");
    await waitFor(() => expect(executions()).toBe(before + 2));
    await release(true);
    await waitFor(() =>
      expect(within(card(A)).queryByRole("alert")).toBeNull(),
    );
    expect(within(card(A)).getByRole("cell", { name: "A" })).toBeVisible();
    // Only A was read, never the editor's query, and its draft is unchanged.
    expect(runs.every((text) => text === A)).toBe(true);
    expect(editor).toHaveValue(draft);
  });
});
