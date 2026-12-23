/**
 * A query typed on the Query page and not run yet was lost to Back or a
 * reload without a word (w3-routine/675). The page now asks first, as New Entry does
 * (w5/1166); the query it opened with, a snippet and a query just run are
 * not drafts and leave at once.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { Link } from "@tanstack/react-router";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { QueryShellQuery } from "@/graphql/definitions";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
} from "@/common/components/ui/sheet";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import LedgerQueryPage from "../index";

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    ariaLabel,
    value,
    onChange,
  }: {
    ariaLabel: string;
    value: string;
    onChange: (value: string) => void;
  }) => (
    <textarea
      aria-label={ariaLabel}
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  ),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));
vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: null }),
}));
vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));

const TYPED = "SELECT account WHERE number > 0";

function MobileSidebar() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Toggle Sidebar
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left">
          <SheetTitle>Ledger navigation</SheetTitle>
          <SheetDescription>Pages in this ledger</SheetDescription>
          <Link
            to="/ledger/$ledgerOwner/$ledgerName/journal"
            params={{ ledgerOwner: "alice", ledgerName: "books" }}
            onClick={() => setOpen(false)}
          >
            Journal
          </Link>
        </SheetContent>
      </Sheet>
    </>
  );
}

function renderQuery(url: string, mobile = false) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      () =>
        new Observable((observer) => {
          const data: QueryShellQuery = {
            queryShell: {
              __typename: "QueryResult",
              resultType: "table",
              table: {
                __typename: "QueryResultTable",
                types: [
                  { __typename: "QueryColumn", name: "value", dtype: "int" },
                ],
                rows: [[1]],
                t: "table",
              },
              text: null,
            },
          };
          observer.next({ data });
          observer.complete();
        }),
    ),
  });
  return renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/query",
      component: () => (
        <>
          {mobile && <MobileSidebar />}
          <main id={MAIN_CONTENT_ID} tabIndex={-1}>
            <LedgerQueryPage />
          </main>
        </>
      ),
      validateSearch: (search) => ({
        query: typeof search.query === "string" ? search.query : undefined,
      }),
    },
    url,
    (router) => <ApolloProvider client={client}>{router}</ApolloProvider>,
  );
}

beforeEach(() => {
  const storage = new Map<string, string>();
  vi.mocked(localStorage.getItem).mockImplementation(
    (key) => storage.get(key) ?? null,
  );
  vi.mocked(localStorage.setItem).mockImplementation((key, value) => {
    storage.set(key, value);
  });
});

describe("Query page draft on Back and reload", () => {
  it.each(["Keep editing", "Escape"] as const)(
    "returns focus to the editor with %s after the mobile sidebar closes",
    async (action) => {
      const user = userEvent.setup();
      await renderQuery("/ledger/alice/books/query", true);
      const editor = screen.getByRole("textbox", { name: "BQL query" });
      await user.clear(editor);
      await user.type(editor, TYPED);
      await user.click(screen.getByRole("button", { name: "Toggle Sidebar" }));
      await user.click(screen.getByRole("link", { name: "Journal" }));
      expect(
        await screen.findByRole("dialog", { name: "Discard what you typed?" }),
      ).toBeVisible();

      if (action === "Escape") {
        await user.keyboard("{Escape}");
      } else {
        await user.click(screen.getByRole("button", { name: action }));
      }
      await waitFor(() => expect(editor).toHaveFocus());
      expect(editor).toHaveValue(TYPED);
      expect(window.location.pathname).toBe("/ledger/alice/books/query");
    },
  );

  it("asks before Back or a reload throws away a typed query", async () => {
    const user = userEvent.setup();
    await renderQuery("/ledger/alice/books/query");
    const editor = screen.getByRole("textbox", { name: "BQL query" });
    // A snippet is the page's own text, not the reader's.
    await user.click(
      screen.getByRole("button", { name: "select * from entries" }),
    );
    expect(editor).toHaveValue("select * from entries");
    expect(reloadIsWarned()).toBe(false);

    await user.clear(editor);
    await user.type(editor, TYPED);
    expect(reloadIsWarned()).toBe(true);

    pressBack();
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() =>
      expect(window.location.pathname).toBe("/ledger/alice/books/query"),
    );
    expect(editor).toHaveValue(TYPED);
    await waitFor(() => expect(editor).toHaveFocus());

    pressBack();
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("runs a typed query and leaves after it without asking", async () => {
    const user = userEvent.setup();
    const router = await renderQuery(
      `/ledger/alice/books/query?query=${encodeURIComponent("SELECT 1")}`,
    );
    const editor = screen.getByRole("textbox", { name: "BQL query" });
    expect(editor).toHaveValue("SELECT 1");
    expect(reloadIsWarned()).toBe(false);

    await user.clear(editor);
    await user.type(editor, TYPED);
    await user.click(screen.getByRole("button", { name: "Execute Query" }));
    await waitFor(() =>
      expect(router.state.location.search).toMatchObject({ query: TYPED }),
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(reloadIsWarned()).toBe(false);

    pressBack();
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
