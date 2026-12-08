/**
 * An Ask link whose question is a bare number, such as `/agent?q=2016`,
 * answered HTTP 500: the router decodes `2016` as a number and the route
 * required a string (w5/1293, the gap left by w3-routine/630). This opens the
 * real route's search validation and page in a router, because the router lays
 * the validated search over the raw one: a schema that dropped `q` would still
 * hand the page the raw `[1]`.
 */
import { act, cleanup, render, screen } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Route as AgentRoute } from "../ledger.$ledgerOwner.$ledgerName.agent";

const sendMessage = vi.hoisted(() => vi.fn());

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
vi.mock("@/common/hooks/use-ledger", () => ({
  useLedger: () => ({ ledgerDisplayName: "books" }),
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/features/ai-agent/hooks/use-agent-session", () => ({
  useAgentSession: () => ({ sessionId: "session-1" }),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));
vi.mock("@/common/components/ai-cfo-upgrade-panel", () => ({
  AiCfoUpgradePanel: () => null,
}));
vi.mock("@/common/hooks/use-temp-asset-upload", () => ({
  useTempAssetUpload: () => ({ uploadFile: vi.fn() }),
}));
vi.mock("@/features/ai-agent/pages/agent/use-temp-asset-download-url", () => ({
  useTempAssetDownloadUrl: () => ({ fetchDownloadUrl: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  sendMessage.mockClear();
});

/** Opens `/ledger/alice/books/agent<query>` through the real route. */
async function openAsk(query: string) {
  const root = createRootRoute({ component: Outlet });
  const agentRoute = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/agent",
    validateSearch: AgentRoute.options.validateSearch,
    component: AgentRoute.options.component,
  });
  const router = createRouter({
    routeTree: root.addChildren([agentRoute]),
    history: createMemoryHistory({
      initialEntries: [`/ledger/alice/books/agent${query}`],
    }),
    isServer: false,
  });
  await router.load();
  await act(async () => {
    render(<RouterProvider router={router} />);
  });
  return screen.findByPlaceholderText(
    "Ask about your ledger, or attach a receipt or statement…",
  );
}

describe("/ledger/$ledgerOwner/$ledgerName/agent ?q=", () => {
  it.each([
    ["2016", "2016"],
    ["true", "true"],
    ["%5B1%5D", ""],
    ["null", ""],
    // Controls: words, and the quoted form the router writes itself.
    ["how+much", "how much"],
    ["%222016%22", "2016"],
  ])("?q=%s opens Ask with %j in the box, unsent", async (q, expected) => {
    const composer = await openAsk(`?q=${q}`);
    expect(composer).toHaveValue(expected);
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it("opens Ask with an empty box when there is no q", async () => {
    expect(await openAsk("")).toHaveValue("");
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
