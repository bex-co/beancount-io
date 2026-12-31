/**
 * Out of date → Refresh evicts the whole Apollo cache. Apollo then refetches
 * every query with the old result still in `data`, and the ledger layout used
 * to answer that with its loading shell — unmounting the page, so an unsaved
 * file or an unexecuted BQL query vanished (w4/m46). These cases drive the
 * real router, LedgerLayout, Out of date indicator, file editor, BQL page and
 * Apollo cache; only Monaco and the layout's unrelated chrome are stubbed.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import type { EditorProps } from "@monaco-editor/react";
import type { SelectionNode } from "graphql";
import { GraphQLError } from "graphql";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { base64Decode, base64Encode } from "@/common/lib/utils/encode";
import {
  BulkEntriesDocument,
  GetLatestLedgerCommitDocument,
} from "@/graphql/definitions";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import LedgerFileView from "@/features/ledger-editor/file-editor/components/ledger-file-view";
import LedgerQueryPage from "@/features/bql/pages";
import { FileDraftGuard } from "@/features/ledger-editor/shared/components/file-draft-guard";
import { FilesWorkspaceContext } from "@/features/ledger-editor/shared/hooks/use-files-workspace";
import { DraftSessionNotice } from "@/common/components/draft-session-notice";
import {
  discardFileDrafts,
  useUnsavedFiles,
} from "@/features/ledger-editor/shared/hooks/use-file-drafts";
import { NewDirectiveDialog } from "@/features/journal/components/new-directive-dialog";
import { AddBudgetDialog } from "@/features/ledger-data/budget/add-budget-dialog";
import { LedgerLayout } from "../index";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), info: vi.fn(), success: vi.fn() },
  Toaster: () => null,
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));
vi.mock("@/common/components/billing/failed-renewal-banner", () => ({
  FailedRenewalBanner: () => null,
}));
vi.mock("@/common/components/billing/billing-status-banner", () => ({
  BillingStatusBanner: () => null,
}));
vi.mock("../limit-refusal-reader-provider", () => ({
  LimitRefusalReaderProvider: ({ children }: { children: React.ReactNode }) =>
    children,
}));
vi.mock("../ledger-sidebar", () => ({ LedgerSidebar: () => null }));
vi.mock("../ledger-layout-background-queries", () => ({
  LedgerLayoutBackgroundQueries: () => null,
}));
// The real header is mostly navigation; keep only its real refresh control.
vi.mock("../layout-header", async () => {
  const { LedgerOutOfDateIndicator } =
    await import("../ledger-out-of-date-indicator");
  return {
    LayoutHeader: ({ ledgerId }: { ledgerId: string }) => (
      <LedgerOutOfDateIndicator ledgerId={ledgerId} />
    ),
  };
});
vi.mock("@/common/hooks/use-mobile", () => ({ useIsMobile: () => false }));
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/page-header", () => ({ PageHeader: () => null }));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

// Monaco's browser runtime only: the editors keep their own value, change and
// mount handling. Unknown Monaco API surface is a no-op.
vi.mock("@/common/components/monaco-editor", async () => {
  const { useEffect, useRef } = await import("react");
  const noop: object = new Proxy(function () {}, {
    get: (_target, key) =>
      key === "then" ? undefined : key === Symbol.toPrimitive ? () => 0 : noop,
    apply: () => noop,
  });
  return {
    MonacoEditor: (props: EditorProps) => {
      const latest = useRef(props);
      const input = useRef<HTMLTextAreaElement>(null);
      latest.current = props;
      useEffect(() => {
        const model = new Proxy(
          {
            getLineCount: () => (input.current?.value ?? "").split("\n").length,
            getLineMaxColumn: () => 1,
            getValue: () => input.current?.value ?? "",
          },
          { get: (target, key) => Reflect.get(target, key) ?? noop },
        );
        const editor = new Proxy(
          {
            getModel: () => model,
            getDomNode: () => input.current,
            getValue: () => input.current?.value ?? "",
            hasTextFocus: () => document.activeElement === input.current,
            focus: () => input.current?.focus(),
            deltaDecorations: () => [],
            getContribution: () => undefined,
          },
          { get: (target, key) => Reflect.get(target, key) ?? noop },
        );
        latest.current.beforeMount?.(noop as never);
        latest.current.onMount?.(editor as never, noop as never);
      }, []);
      return (
        <textarea
          ref={input}
          aria-label={
            (props.language ?? props.defaultLanguage) === "bql"
              ? "BQL source"
              : "File source"
          }
          readOnly={Boolean(props.options?.readOnly)}
          value={props.value ?? ""}
          onChange={(event) =>
            props.onChange?.(event.target.value, {} as never)
          }
        />
      );
    },
  };
});

const OWNER = "qa";
const NAME = "books";
const LEDGER_ID = `${OWNER}/${NAME}`;
const PATH = "notes.txt";
const originalUrl = window.location.href;
const originalState: unknown = window.history.state;

/** Complete data for any operation: every selected field, nulls by default. */
function fill(
  selections: readonly SelectionNode[],
  values: Record<string, unknown> = {},
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const node of selections) {
    if (node.kind !== "Field") continue;
    const key = node.alias?.value ?? node.name.value;
    const value = values[key];
    if (key === "__typename") out[key] = "Fixture";
    else if (
      node.selectionSet &&
      value &&
      typeof value === "object" &&
      !Array.isArray(value)
    )
      out[key] = fill(
        node.selectionSet.selections,
        value as Record<string, unknown>,
      );
    else if (value !== undefined) out[key] = value;
    else if (node.selectionSet) out[key] = fill(node.selectionSet.selections);
    else out[key] = null;
  }
  return out;
}

type Reply = Record<string, unknown> | Error;
const REMOTE = "qa-20261022 remote revision\n";

const initialServer = () => ({
  head: "c1",
  file: { sha: "s1", text: "qa-20261022 original\n" },
  /** While set, reads wait for `release()`; a hold queues one reply each. */
  hold: false,
  held: [] as Array<() => void>,
  fail: false,
  updates: [] as Array<Record<string, unknown>>,
  updateReply: undefined as Error | undefined,
  queries: [] as string[],
  reads: [] as string[],
  signedIn: true,
  refused: [] as string[],
  entries: [] as Array<Record<string, unknown>>,
});
const server = initialServer();

function reply(
  operationName: string,
  variables: Record<string, unknown>,
): Reply {
  switch (operationName) {
    case "GetCurrentUser":
      return { userProfile: server.signedIn ? { id: "qa-owner" } : null };
    case "GetLedger":
      return {
        getLedger: {
          id: variables.ledgerId,
          name: String(variables.ledgerId).split("/")[1],
          fullName: variables.ledgerId,
          permissions: { admin: false, pull: true, push: true },
          options: {
            operatingCurrency: ["USD"],
            renderCommas: true,
            nameIncome: "Income",
          },
          favaOptions: { conversionCurrencies: [] },
        },
      };
    case "GetLatestLedgerCommit":
      return { getLatestLedgerCommit: { sha: server.head } };
    case "GetLedgerFile": {
      const path = String(variables.path);
      const file =
        path === PATH ? server.file : { sha: "o1", text: `other ${path}\n` };
      return {
        getLedgerFile: {
          name: path,
          path,
          type: "file",
          sha: file.sha,
          size: file.text.length,
          content: base64Encode(file.text),
        },
      };
    }
    case "GetLedgerErrors":
      return { getLedgerErrors: [] };
    case "GetLedgerAccounts":
      return { getLedgerAccounts: ["Assets:Cash", "Expenses:Food"] };
    case "GetLedgerAccountDirectives":
      return {
        getLedgerAccountDirectives: ["Assets:Cash", "Expenses:Food"].map(
          (account) => ({ account, openedAt: "2000-01-01", closedAt: null }),
        ),
      };
    case "GetLedgerCurrencies":
      return { getLedgerCurrencies: ["USD"] };
    case "GetLedgerPayees":
      return { getLedgerPayees: [] };
    case "GetLedgerNarrations":
      return { getLedgerNarrations: [] };
    case "BulkEntries":
      server.entries.push(variables);
      // Saved entries are a new commit on the ledger.
      server.head = `c-entries-${server.entries.length}`;
      return { bulkEntries: { success: true } };
    case "UpdateLedgerFile":
      server.updates.push(variables);
      if (server.updateReply) return server.updateReply;
      // A saved file is a new commit on the ledger.
      server.head = "c3";
      server.file = {
        sha: "s3",
        text: base64Decode(String(variables.content)),
      };
      return { updateLedgerFile: { sha: "s3" } };
    case "QueryShell":
      server.queries.push(String(variables.query));
      return {
        queryShell: { resultType: "table", table: { types: [], rows: [] } },
      };
    default:
      return {};
  }
}

const link = new ApolloLink(
  (operation) =>
    new Observable((observer) => {
      const isRead = !/^\s*mutation/.test(
        operation.query.loc?.source.body ?? "",
      );
      const send = () => {
        if (isRead) server.reads.push(operation.operationName ?? "");
        if (
          !server.signedIn &&
          operation.operationName &&
          ["GetLatestLedgerCommit", "BulkEntries", "UpdateLedgerFile"].includes(
            operation.operationName,
          )
        ) {
          server.refused.push(operation.operationName);
          observer.next({
            errors: [
              new GraphQLError("Sign in required", {
                extensions: { code: "UNAUTHENTICATED" },
              }),
            ],
          });
          observer.complete();
          return;
        }
        if (
          server.fail &&
          isRead &&
          operation.operationName !== "GetLatestLedgerCommit"
        ) {
          observer.error(new Error("network down"));
          return;
        }
        const data = reply(operation.operationName ?? "", operation.variables);
        if (data instanceof Error) {
          observer.error(data);
          return;
        }
        const definition = operation.query.definitions.find(
          (item) => item.kind === "OperationDefinition",
        );
        observer.next({
          data:
            definition && "selectionSet" in definition
              ? fill(definition.selectionSet.selections, data)
              : data,
        });
        observer.complete();
      };
      if (server.hold && isRead) server.held.push(send);
      else send();
    }),
);

function release() {
  server.hold = false;
  const queued = server.held.splice(0);
  queued.forEach((send) => send());
}

let client: ApolloClient;

function renderAt(url: string) {
  window.history.replaceState(null, "", url);
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([authErrorLink, link]),
  });
  const root = createRootRouteWithContext<{ userProfile: unknown }>()({
    component: Outlet,
  });
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "ledger/$ledgerOwner/$ledgerName",
    component: LedgerLayout,
  });
  const query = createRoute({
    getParentRoute: () => ledger,
    path: "query",
    validateSearch: (search: Record<string, unknown>) => ({
      query: typeof search.query === "string" ? search.query : undefined,
    }),
    component: LedgerQueryPage,
  });
  const file = createRoute({
    getParentRoute: () => ledger,
    path: "files/blob/$branch/$",
    validateSearch: (search: Record<string, unknown>) => ({
      editMode:
        search.editMode === true || search.editMode === "true" || undefined,
    }),
    component: function FileRoute() {
      const params = file.useParams();
      const { editMode } = file.useSearch();
      const filePath = params._splat ?? "";
      const unsaved = useUnsavedFiles(LEDGER_ID);
      // The Files workspace's drafts, their notice and their guard, without
      // its tree.
      return (
        <FilesWorkspaceContext.Provider
          value={{
            ledgerId: LEDGER_ID,
            currentPath: filePath,
            currentType: "file",
          }}
        >
          {unsaved.length > 0 && <DraftSessionNotice />}
          <LedgerFileView
            ledgerId={LEDGER_ID}
            filePath={filePath}
            isEditMode={editMode}
          />
          <FileDraftGuard ledgerId={LEDGER_ID} />
        </FilesWorkspaceContext.Provider>
      );
    },
  });
  const journal = createRoute({
    getParentRoute: () => ledger,
    path: "journal",
    component: function Journal() {
      const [open, setOpen] = useState(true);
      return (
        <NewDirectiveDialog
          open={open}
          onOpenChange={setOpen}
          ledgerId={LEDGER_ID}
          activeTab="transaction"
          onActiveTabChange={() => {}}
        />
      );
    },
  });
  // Update Budget on a budget's card: the account, cadence and currency are
  // the budget's, the amount starts from its target.
  const budget = createRoute({
    getParentRoute: () => ledger,
    path: "budget",
    component: function Budget() {
      const [open, setOpen] = useState(true);
      return (
        <AddBudgetDialog
          open={open}
          onOpenChange={setOpen}
          ledgerId={LEDGER_ID}
          lockedAccount="Expenses:Food"
          lockedCurrency="USD"
          defaultAmount="250"
        />
      );
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([
      ledger.addChildren([query, file, journal, budget]),
    ]),
    history: createMemoryHistory({ initialEntries: [url] }),
    context: { userProfile: { id: "qa-owner" } },
  });
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  return router;
}

/** Another writer commits; the indicator's next poll notices it. */
async function remoteCommit(text = REMOTE) {
  // The indicator takes the first head it reads as its baseline one task
  // later. A commit before then would become that baseline and never show.
  await waitFor(() =>
    expect(
      client.readQuery({
        query: GetLatestLedgerCommitDocument,
        variables: { ledgerId: LEDGER_ID },
      }),
    ).not.toBeNull(),
  );
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  server.head = "c2";
  server.file = { sha: "s2", text };
  await act(async () => {
    await client.refetchQueries({ include: [GetLatestLedgerCommitDocument] });
  });
  return screen.findByRole("button", {
    name: "Out of date — click to refresh",
  });
}

const fileSource = () => screen.getByRole("textbox", { name: "File source" });

/** Refresh, then wait for the indicator to clear as the reads land. */
async function refreshAndSettle() {
  fireEvent.click(await remoteCommit());
  await waitFor(() =>
    expect(screen.queryByRole("button", { name: /Out of date/ })).toBeNull(),
  );
}

beforeEach(() => {
  Object.assign(server, initialServer());
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(hardNavigate).mockClear();
  localStorage.clear();
});
afterEach(() => {
  cleanup();
  discardFileDrafts(LEDGER_ID);
  client?.stop();
  window.history.replaceState(originalState, "", originalUrl);
});

describe("a session ends with a draft open", () => {
  const notice = () => screen.findByText(/signed out.*save what you typed/i);
  const poll = () =>
    act(async () => {
      await client
        .refetchQueries({ include: [GetLatestLedgerCommitDocument] })
        .catch(() => {});
    });
  const journalPath = `/ledger/${LEDGER_ID}/journal?action=new-entry&directive=transaction`;

  it.each(["poll", "submit"])(
    "keeps a transaction through a refused %s and saves after sign-in",
    async (firstFailure) => {
      const router = renderAt(journalPath);
      const user = userEvent.setup();
      const payee = await screen.findByRole("combobox", { name: "Payee" });
      await user.type(payee, "Fixture payee");
      await user.keyboard("{Escape}");
      for (const [index, account] of [
        "Assets:Cash",
        "Expenses:Food",
      ].entries()) {
        const input = await screen.findByRole("combobox", {
          name: `Posting ${index + 1} account`,
        });
        await user.click(input);
        await user.click(await screen.findByRole("option", { name: account }));
        fireEvent.change(screen.getAllByRole("spinbutton")[index]!, {
          target: { value: index === 0 ? "-4.25" : "4.25" },
        });
      }
      const submit = screen.getByRole("button", {
        name: "Create Transaction Entry",
      });
      if (firstFailure === "poll") payee.focus();
      server.signedIn = false;
      if (firstFailure === "poll") await poll();
      else await user.click(submit);
      expect(await notice()).toBeVisible();
      expect(hardNavigate).not.toHaveBeenCalled();
      const signIn = screen.getByRole("link", { name: "Sign In" });
      expect(signIn).toHaveAttribute("href", "/auth/login");
      expect(signIn).toHaveAttribute("target", "_blank");
      expect(signIn).toHaveAttribute(
        "rel",
        expect.stringContaining("noopener"),
      );
      expect(payee).toHaveValue("Fixture payee");
      expect(router.state.location.pathname).toBe(
        `/ledger/${LEDGER_ID}/journal`,
      );
      expect(server.entries).toHaveLength(0);
      expect(server.refused).toContain(
        firstFailure === "poll" ? "GetLatestLedgerCommit" : "BulkEntries",
      );

      server.signedIn = true;
      if (firstFailure === "poll") {
        signIn.focus();
        await act(async () => {
          window.dispatchEvent(new Event("focus"));
        });
        await waitFor(() => expect(signIn).not.toBeInTheDocument());
        expect(payee).toHaveFocus();
      }
      await user.click(submit);
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "New Entry" })).toBeNull(),
      );
      expect(server.entries).toHaveLength(1);
      expect(server.entries[0]?.entries).toEqual([
        expect.objectContaining({
          transaction: expect.objectContaining({ payee: "Fixture payee" }),
        }),
      ]);
    },
  );

  it("keeps the file draft through both refusal paths and saves it after sign-in", async () => {
    renderAt(`/ledger/${LEDGER_ID}/files/blob/main/${PATH}?editMode=true`);
    const editor = await screen.findByRole("textbox", { name: "File source" });
    const draft = "unsaved file text\n";
    fireEvent.change(editor, { target: { value: draft } });
    const user = userEvent.setup();
    const save = screen.getByRole("button", { name: "Save" });
    server.signedIn = false;
    await poll();
    expect(await notice()).toBeVisible();
    await user.click(save);
    await waitFor(() => expect(server.refused).toContain("UpdateLedgerFile"));
    await waitFor(() => expect(save).toBeEnabled());
    expect(await notice()).toBeVisible();
    expect(editor).toHaveValue(draft);
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(server.updates).toHaveLength(0);

    server.signedIn = true;
    await user.click(save);
    await screen.findByRole("button", { name: "Saved" });
    expect(server.updates).toHaveLength(1);
    expect(server.file.text).toBe(draft);
    expect(editor).toHaveValue(draft);
    expect(editor).not.toHaveAttribute("readonly");
  });

  it.each(["poll", "submit"])(
    "redirects a page with no draft after a refused %s",
    async (failure) => {
      renderAt(journalPath);
      await screen.findByRole("dialog", { name: "New Entry" });
      server.signedIn = false;
      if (failure === "poll") {
        await poll();
      } else {
        await act(async () => {
          await client
            .mutate({
              mutation: BulkEntriesDocument,
              variables: { ledgerId: LEDGER_ID, entries: [] },
            })
            .catch(() => {});
        });
      }
      await waitFor(() =>
        expect(hardNavigate).toHaveBeenCalledWith(
          `/auth/login?next=${encodeURIComponent(journalPath)}`,
        ),
      );
      expect(screen.queryByText(/signed out.*save what you typed/i)).toBeNull();
    },
  );

  // Query had no draft notice, so the check went to sign-in and the typed
  // query was gone after signing in (w5/1441).
  it("keeps a typed query through a refused check, and Execute sends it after sign-in", async () => {
    renderAt(`/ledger/${LEDGER_ID}/query`);
    const editor = await screen.findByRole("textbox", { name: "BQL source" });
    const draft = "select * from accounts limit 3";
    fireEvent.change(editor, { target: { value: draft } });

    server.signedIn = false;
    await poll();
    expect(await notice()).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(server.refused).toContain("GetLatestLedgerCommit");
    expect(editor).toHaveValue(draft);

    server.signedIn = true;
    await userEvent.click(
      screen.getByRole("button", { name: /Execute Query/ }),
    );
    await waitFor(() => expect(server.queries).toEqual([draft]));
  });

  it("redirects Query with nothing typed after a refused check", async () => {
    const queryPath = `/ledger/${LEDGER_ID}/query`;
    renderAt(queryPath);
    await screen.findByRole("textbox", { name: "BQL source" });
    server.signedIn = false;
    await poll();
    await waitFor(() =>
      expect(hardNavigate).toHaveBeenCalledWith(
        `/auth/login?next=${encodeURIComponent(queryPath)}`,
      ),
    );
    expect(screen.queryByText(/signed out.*save what you typed/i)).toBeNull();
  });

  it("can try the redirect again after the document stays open", async () => {
    renderAt(journalPath);
    await screen.findByRole("dialog", { name: "New Entry" });
    server.signedIn = false;
    await poll();
    expect(hardNavigate).toHaveBeenCalledOnce();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    await poll();
    expect(hardNavigate).toHaveBeenCalledTimes(2);
  });
});

describe("Out of date → Refresh with an unsaved file", () => {
  const DRAFT = "qa-20261022 original\nLOCAL_BUFFER_m46\n";

  async function editDraft() {
    const router = renderAt(
      `/ledger/${LEDGER_ID}/files/blob/main/${PATH}?editMode=true`,
    );
    const editor = await screen.findByRole("textbox", { name: "File source" });
    await waitFor(() => expect(editor).not.toHaveAttribute("readonly"));
    fireEvent.change(editor, { target: { value: DRAFT } });
    editor.focus();
    return { router, editor, main: screen.getByRole("main") };
  }

  it("keeps the page, editor and draft while the refresh loads and after it lands", async () => {
    const { editor, main } = await editDraft();
    const refresh = await remoteCommit();

    server.hold = true;
    fireEvent.click(refresh);
    await waitFor(() => expect(server.held.length).toBeGreaterThan(0));
    expect(screen.getByRole("main")).toBe(main);
    expect(fileSource()).toBe(editor);
    expect(editor).toHaveValue(DRAFT);

    await act(async () => release());
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: /Out of date/ })).toBeNull(),
    );
    expect(screen.getByRole("main")).toBe(main);
    expect(fileSource()).toBe(editor);
    expect(editor).toHaveValue(DRAFT);
    expect(editor).not.toHaveAttribute("readonly");
  });

  it("saves the draft against the revision it was edited from, and keeps it when refused", async () => {
    const { editor } = await editDraft();
    await refreshAndSettle();

    server.updateReply = new Error("File was changed since it was opened");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(server.updates).toHaveLength(1));
    expect(server.updates[0]).toMatchObject({ path: PATH, sha: "s1" });
    expect(base64Decode(String(server.updates[0]!.content))).toBe(DRAFT);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      `${PATH} wasn't saved:`,
    );
    expect(fileSource()).toBe(editor);
    expect(editor).toHaveValue(DRAFT);
    expect(editor).not.toHaveAttribute("readonly");
  });

  it("takes the refreshed file only on an explicit discard", async () => {
    const { router, editor } = await editDraft();
    await refreshAndSettle();
    expect(editor).toHaveValue(DRAFT);

    await userEvent.click(screen.getByRole("button", { name: "Done" }));
    await userEvent.click(
      await screen.findByRole("button", { name: "Discard" }),
    );
    await waitFor(() =>
      expect(router.state.location.search).not.toHaveProperty("editMode", true),
    );
    await waitFor(() => expect(fileSource()).toHaveValue(REMOTE));
    expect(server.updates).toHaveLength(0);
  });

  it("keeps the draft and reports a refresh that fails, without an error page", async () => {
    const { editor, main } = await editDraft();
    const refresh = await remoteCommit();

    server.fail = true;
    fireEvent.click(refresh);
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          id: expect.stringMatching(/^ledger-refresh-failed/),
          action: expect.objectContaining({ label: "Try Again" }),
        }),
      ),
    );
    expect(screen.getByRole("main")).toBe(main);
    expect(fileSource()).toBe(editor);
    expect(editor).toHaveValue(DRAFT);
    expect(screen.queryByText(/Failed to load/i)).toBeNull();
    // One toast for the ledger and file failures, whose Try again refetches.
    expect(
      new Set(
        vi.mocked(toast.error).mock.calls.map(([, options]) => options?.id),
      ),
    ).toEqual(new Set([expect.stringMatching(/^ledger-refresh-failed/)]));

    server.fail = false;
    server.reads = [];
    const [, options] = vi.mocked(toast.error).mock.calls.at(-1)!;
    const action = options?.action as { onClick: () => void };
    await act(async () => action.onClick());
    await waitFor(() => expect(server.reads.length).toBeGreaterThan(0));
    expect(fileSource()).toBe(editor);
    expect(editor).toHaveValue(DRAFT);
  });
});

describe("Saving a file", () => {
  const SAVED = "qa-20261101 original\nsaved by this tab\n";

  async function save() {
    renderAt(`/ledger/${LEDGER_ID}/files/blob/main/${PATH}?editMode=true`);
    const editor = await screen.findByRole("textbox", { name: "File source" });
    await waitFor(() => expect(editor).not.toHaveAttribute("readonly"));
    fireEvent.change(editor, { target: { value: SAVED } });
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await screen.findByRole("button", { name: "Saved" });
    await waitFor(() => expect(fileSource()).toHaveValue(SAVED));
  }

  /** The indicator's next poll, after the save's refetches have settled. */
  async function poll() {
    await act(async () => {
      await client.refetchQueries({ include: [GetLatestLedgerCommitDocument] });
    });
  }

  it("does not report the user's own save as out of date (w3-routine/650)", async () => {
    await save();
    expect(server.head).toBe("c3");
    await poll();
    await poll();
    expect(screen.queryByRole("button", { name: /Out of date/ })).toBeNull();
  });

  it("still reports a commit made elsewhere after the save", async () => {
    await save();
    await poll();
    expect(await remoteCommit()).toBeInTheDocument();
  });
});

describe("Saving a budget", () => {
  async function save() {
    renderAt(`/ledger/${LEDGER_ID}/budget`);
    const update = await screen.findByRole("button", { name: "Update Budget" });
    await waitFor(() => expect(update).toBeEnabled());
    await userEvent.click(update);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(server.entries).toHaveLength(1);
  }

  async function poll() {
    await act(async () => {
      await client.refetchQueries({ include: [GetLatestLedgerCommitDocument] });
    });
  }

  it("does not report the user's own budget as out of date (w5/1230)", async () => {
    await save();
    expect(server.head).toBe("c-entries-1");
    await poll();
    await poll();
    expect(screen.queryByRole("button", { name: /Out of date/ })).toBeNull();
  });

  it("still reports a commit made elsewhere after the save", async () => {
    await save();
    await poll();
    expect(await remoteCommit()).toBeInTheDocument();
  });
});

describe("a retained draft and the file identity", () => {
  it("never shows a draft on another file, and resumes it on its own", async () => {
    // other.txt is already cached, so returning to it renders at once.
    const router = renderAt(`/ledger/${LEDGER_ID}/files/blob/main/other.txt`);
    await waitFor(() => expect(fileSource()).toHaveValue("other other.txt\n"));
    await act(async () => {
      await router.navigate({
        to: `/ledger/${LEDGER_ID}/files/blob/main/${PATH}`,
        search: { editMode: true },
      });
    });
    await waitFor(() => expect(fileSource()).toHaveValue(server.file.text));
    const editor = fileSource();
    await waitFor(() => expect(editor).not.toHaveAttribute("readonly"));
    fireEvent.change(editor, { target: { value: "LOCAL_BUFFER_m46\n" } });

    await act(async () => {
      await router.navigate({
        to: `/ledger/${LEDGER_ID}/files/blob/main/other.txt`,
        search: { editMode: true },
      });
    });
    // Another file of the ledger opens without asking.
    await waitFor(() => expect(fileSource()).toHaveValue("other other.txt\n"));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(fileSource()).not.toBe(editor);

    await act(async () => {
      await router.navigate({
        to: `/ledger/${LEDGER_ID}/files/blob/main/${PATH}`,
      });
    });
    await waitFor(() => expect(fileSource()).toHaveValue("LOCAL_BUFFER_m46\n"));
    // A file with a draft opens ready to go on with it.
    expect(fileSource()).not.toHaveAttribute("readonly");
  });

  it("asks before the ledger's other pages, and before another ledger", async () => {
    const router = renderAt(
      `/ledger/${LEDGER_ID}/files/blob/main/${PATH}?editMode=true`,
    );
    const editor = await screen.findByRole("textbox", { name: "File source" });
    await waitFor(() => expect(editor).not.toHaveAttribute("readonly"));
    fireEvent.change(editor, { target: { value: "LOCAL_BUFFER_m46\n" } });

    for (const to of [
      `/ledger/${LEDGER_ID}/query`,
      `/ledger/${OWNER}/other/files/blob/main/${PATH}`,
    ]) {
      await act(async () => {
        void router.navigate({ to });
        await Promise.resolve();
      });
      const dialog = await screen.findByRole("dialog", {
        name: "Unsaved Changes",
      });
      expect(dialog).toHaveTextContent(PATH);
      await userEvent.click(screen.getByRole("button", { name: "Stay" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      expect(fileSource()).toHaveValue("LOCAL_BUFFER_m46\n");
    }
  });
});

describe("identity isolation around a refresh", () => {
  it("never keeps one ledger's page while another ledger loads", async () => {
    const router = renderAt(`/ledger/${LEDGER_ID}/files/blob/main/${PATH}`);
    await waitFor(() => expect(fileSource()).toHaveValue(server.file.text));
    const main = screen.getByRole("main");

    server.hold = true;
    await act(async () => {
      void router.navigate({
        to: `/ledger/${OWNER}/other/files/blob/main/${PATH}`,
      });
    });
    await waitFor(() => expect(server.held.length).toBeGreaterThan(0));
    expect(main.isConnected).toBe(false);
    expect(screen.queryByRole("textbox", { name: "File source" })).toBeNull();

    await act(async () => release());
    await waitFor(() => expect(fileSource()).toHaveValue(server.file.text));
    expect(screen.getByRole("main")).not.toBe(main);
  });

  it("does not let a delayed read of the old file land on the new one", async () => {
    const router = renderAt(`/ledger/${LEDGER_ID}/files/blob/main/${PATH}`);
    await waitFor(() => expect(fileSource()).toHaveValue(server.file.text));
    const refresh = await remoteCommit();

    // Refresh starts the old file's read; leave for another file before it lands.
    server.hold = true;
    fireEvent.click(refresh);
    await waitFor(() => expect(server.held.length).toBeGreaterThan(0));
    await act(async () => {
      await router.navigate({
        to: `/ledger/${LEDGER_ID}/files/blob/main/other.txt`,
      });
    });
    await act(async () => release());

    await waitFor(() => expect(fileSource()).toHaveValue("other other.txt\n"));
    expect(fileSource()).not.toHaveValue(REMOTE);
  });
});

describe("Out of date → Refresh in view mode", () => {
  it("shows the refreshed file in the same editor", async () => {
    renderAt(`/ledger/${LEDGER_ID}/files/blob/main/${PATH}`);
    const editor = await screen.findByRole("textbox", { name: "File source" });
    await waitFor(() => expect(editor).toHaveValue("qa-20261022 original\n"));

    fireEvent.click(await remoteCommit());
    await waitFor(() => expect(fileSource()).toHaveValue(REMOTE));
    expect(fileSource()).toBe(editor);
  });
});

describe("Out of date → Refresh with an unexecuted BQL query", () => {
  it("keeps the query, then Execute sends it unchanged", async () => {
    renderAt(`/ledger/${LEDGER_ID}/query`);
    const editor = await screen.findByRole("textbox", { name: "BQL source" });
    const main = screen.getByRole("main");
    const draft = "select * from accounts limit 3";
    fireEvent.change(editor, { target: { value: draft } });
    expect(editor).toHaveValue(draft);

    const refresh = await remoteCommit();
    server.hold = true;
    fireEvent.click(refresh);
    await waitFor(() => expect(server.held.length).toBeGreaterThan(0));
    expect(screen.getByRole("main")).toBe(main);
    expect(screen.getByRole("textbox", { name: "BQL source" })).toBe(editor);
    await act(async () => release());

    expect(screen.getByRole("main")).toBe(main);
    expect(editor).toHaveValue(draft);
    await userEvent.click(
      screen.getByRole("button", { name: /Execute Query/ }),
    );
    await waitFor(() => expect(server.queries).toEqual([draft]));
  });
});
