/**
 * An Ask link whose question is a bare number, such as `/agent?q=2016`,
 * answered HTTP 500: the router decodes `2016` as a number and the route
 * required a string (w5/1293, the gap left by w3-routine/630). This opens the
 * real route's search validation and page in a router, because the router lays
 * the validated search over the raw one: a schema that dropped `q` would still
 * hand the page the raw `[1]`.
 */
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthStatus } from "@/common/server-fn/user";
import {
  parseRouterSearch,
  rewriteSearchInput,
} from "@/common/lib/search-params/router-search";
import { Route as AgentRoute } from "../ledger.$ledgerOwner.$ledgerName.agent";
import { Route as AskRoute } from "../ledger.$ledgerOwner.$ledgerName.ask";

const { sendMessage, uploadFile, useAuthStatus, canWrite } = vi.hoisted(() => ({
  sendMessage: vi.fn(),
  uploadFile: vi.fn(),
  useAuthStatus: vi.fn<() => AuthStatus>(() => "signed-in"),
  canWrite: vi.fn(() => true),
}));

vi.mock("@ai-sdk/react", () => ({
  useChat: () => ({
    messages: [],
    sendMessage,
    status: "ready",
    stop: vi.fn(),
    error: null,
    regenerate: vi.fn(),
    addToolApprovalResponse: vi.fn(),
  }),
}));
// The signed-out notice checks the session with the app's client.
vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useApolloClient: () => ({}),
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerDisplayName: "books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: canWrite() }),
}));
vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus,
}));
vi.mock("@/features/ai-agent/hooks/use-agent-session", () => ({
  useAgentSession: () => ({ sessionId: "session-1" }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({ uploadFile }),
}));
vi.mock("@/features/ai-agent/pages/agent/use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({ fetchDownloadUrl: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  sendMessage.mockClear();
  uploadFile.mockClear();
  useAuthStatus.mockReturnValue("signed-in");
  canWrite.mockReturnValue(true);
});

const placeholder = "Ask about your ledger, or attach a receipt or statement…";

/** Opens `/ledger/alice/books/agent<query>` through the real route. */
async function openAsk(query: string, route = "agent") {
  const root = createRootRoute({ component: Outlet });
  const agentRoute = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/agent",
    validateSearch: AgentRoute.options.validateSearch,
    component: AgentRoute.options.component,
  });
  const loginRoute = createRoute({
    getParentRoute: () => root,
    path: "/auth/login",
    component: () => <h1>Sign in</h1>,
  });
  const askRoute = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/ask",
    validateSearch: AskRoute.options.validateSearch,
    beforeLoad: AskRoute.options.beforeLoad,
  });
  const router = createRouter({
    routeTree: root.addChildren([agentRoute, askRoute, loginRoute]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/alice/books/${route}${query}`],
    }),
    parseSearch: parseRouterSearch,
    rewrite: { input: rewriteSearchInput },
    isServer: false,
  });
  await router.load();
  await act(async () => {
    render(<RouterProvider router={router} />);
  });
  return { router, composer: await screen.findByPlaceholderText(placeholder) };
}

describe("/ledger/$ledgerOwner/$ledgerName/agent ?q=", () => {
  it.each([
    ["2016", "2016"],
    ["true", "true"],
    ["%5B1%5D", "[1]"],
    ["null", "null"],
    ["1.10", "1.10"],
    ["1e3", "1e3"],
    ["12345678901234567890", "12345678901234567890"],
    ["1e400", "1e400"],
    ["-0", "-0"],
    ["007", "007"],
    ["%2B5", "+5"],
    // Controls: words, and the quoted form the router writes itself.
    ["how+much", "how much"],
    ["%222016%22", "2016"],
  ])("?q=%s opens Ask with %j in the box, unsent", async (q, expected) => {
    const { composer } = await openAsk(`?q=${q}`);
    expect(composer).toHaveValue(expected);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("opens Ask with an empty box when there is no q", async () => {
    expect((await openAsk("")).composer).toHaveValue("");
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each(["1.10", "-12.50"])(
    "preserves %s through the /ask redirect",
    async (q) => {
      const { composer, router } = await openAsk(`?q=${q}`, "ask");
      expect(router.state.location.pathname).toBe("/ledger/alice/books/agent");
      expect(composer).toHaveValue(q);
      expect(sendMessage).not.toHaveBeenCalled();
    },
  );

  it("keeps the default decoding for q on other routes and for unrelated keys", () => {
    const unrelated = new URL("https://example.test/about?q=1.10&next=true");
    expect(
      parseRouterSearch(rewriteSearchInput({ url: unrelated }).search),
    ).toEqual({
      q: 1.1,
      next: true,
    });
    const agent = new URL(
      "https://example.test/ledger/alice/books/agent?q=1.10&next=true",
    );
    expect(
      parseRouterSearch(rewriteSearchInput({ url: agent }).search),
    ).toEqual({
      q: "1.10",
      next: true,
    });
  });
});

describe("signing in from Ask", () => {
  it.each(["notice", "Enter"])(
    "returns to the unsent question from %s",
    async (action) => {
      useAuthStatus.mockReturnValue("signed-out");
      const { router, composer } = await openAsk("?q=link+text&lang=fr");
      expect(
        screen.getByText("Sign in to ask questions about this ledger."),
      ).toBeVisible();
      expect(composer).toHaveValue("link text");
      const user = userEvent.setup();
      const typed = "What was the balance? A + B & fees";
      await user.clear(composer);
      await user.type(composer, typed);

      if (action === "Enter") await user.keyboard("{Enter}");
      else await user.click(screen.getByRole("link", { name: /sign in/i }));

      await screen.findByRole("heading", { name: "Sign in" });
      const login = new URL(router.state.location.href, "https://example.test");
      const next = new URL(login.searchParams.get("next")!, login);
      expect(next.pathname).toBe("/ledger/alice/books/agent");
      expect(next.searchParams.get("lang")).toBe("fr");
      expect(next.searchParams.get("q")).toBe(typed);
      expect(
        screen.queryByRole("dialog", { name: "Discard what you typed?" }),
      ).toBeNull();
      expect(sendMessage).not.toHaveBeenCalled();

      useAuthStatus.mockReturnValue("signed-in");
      canWrite.mockReturnValue(false);
      await act(async () => router.history.push(next.pathname + next.search));
      expect(await screen.findByPlaceholderText(placeholder)).toHaveValue(
        typed,
      );
      expect(screen.getByText("Read-only agent")).toBeVisible();
      expect(sendMessage).not.toHaveBeenCalled();
    },
  );

  it("asks before leaving to sign in with an attachment and carries the draft", async () => {
    useAuthStatus.mockReturnValue("signed-out");
    const { router, composer } = await openAsk("");
    const user = userEvent.setup();
    await user.type(composer, "Review this receipt");
    const attach = screen.getByRole("button", { name: "Attach file" });
    await user.click(attach);
    const prompt = screen.getByRole("alertdialog", {
      name: "Sign in to ask questions about this ledger.",
    });
    expect(within(prompt).getByText(/choose the file again/i)).toBeVisible();
    expect(document.querySelector('input[type="file"]')).toBeNull();
    expect(uploadFile).not.toHaveBeenCalled();
    expect(router.state.location.pathname).toBe("/ledger/alice/books/agent");
    await user.click(within(prompt).getByRole("button", { name: "Cancel" }));
    expect(composer).toHaveValue("Review this receipt");
    await waitFor(() => expect(attach).toHaveFocus());

    await user.click(attach);
    await user.click(
      within(screen.getByRole("alertdialog")).getByRole("link", {
        name: /sign in/i,
      }),
    );
    await screen.findByRole("heading", { name: "Sign in" });
    const login = new URL(router.state.location.href, "https://example.test");
    expect(
      new URL(login.searchParams.get("next")!, login).searchParams.get("q"),
    ).toBe("Review this receipt");
    expect(uploadFile).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
