import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentProps, ReactNode } from "react";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import { LedgerLayout } from "../index";

const printStyles = readFileSync(
  resolve(
    process.cwd(),
    "src/common/components/ledger-layout/ledger-print.css",
  ),
  "utf8",
);

const { useRouterState, useParams, useLocation, useNavigate, useQuery } =
  vi.hoisted(() => ({
    useRouterState: vi.fn(),
    useParams: vi.fn(),
    useLocation: vi.fn(),
    useNavigate: vi.fn(() => vi.fn()),
    useQuery: vi.fn(),
  }));

// The failed-renewal banner reads billing state the shell under test does
// not provide; it has its own tests.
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
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useRouterState,
  useParams,
  useLocation,
  useNavigate,
  Outlet: () => <div data-testid="ledger-outlet">outlet</div>,
}));

vi.mock("@apollo/client/react", () => ({ useQuery }));

vi.mock("@/common/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

vi.mock(
  "@/common/providers/react-native-bridge-provider/react-native-bridge",
  () => ({
    isReactNative: () => false,
  }),
);

vi.mock("@/common/providers/ledger-provider", () => ({
  LedgerProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("@/common/providers/ledger-search-params-provider", () => ({
  LedgerSearchParamsProvider: ({ children }: { children: ReactNode }) => (
    <>{children}</>
  ),
}));

vi.mock("../ledger-sidebar", () => ({
  LedgerSidebar: () => <div>sidebar</div>,
}));

vi.mock("../ledger-layout-background-queries", () => ({
  LedgerLayoutBackgroundQueries: () => null,
}));

vi.mock("../ledger-layout-loading", () => ({
  LedgerLayoutLoading: () => <div data-testid="ledger-loading" />,
}));

vi.mock("../layout-header", () => ({
  LayoutHeader: () => <header>ledger controls</header>,
}));

vi.mock("@/common/components/ui/sidebar.tsx", () => ({
  SidebarProvider: (props: ComponentProps<"div">) => <div {...props} />,
}));

describe("LedgerLayout pending outlet", () => {
  const pathname = "/ledger/open_ledger/minimax/journal";
  let state: {
    isLoading: boolean;
    location: { pathname: string; search: Record<string, unknown> };
    matches: { pathname: string; search: Record<string, unknown> }[];
  };

  beforeEach(() => {
    state = {
      isLoading: false,
      location: { pathname, search: {} },
      matches: [{ pathname, search: {} }],
    };
    useRouterState.mockImplementation(
      ({
        select,
      }: {
        select: (
          s: typeof state & { pendingMatches: typeof state.matches },
        ) => unknown;
      }) => select({ ...state, pendingMatches: [state.location] }),
    );
    useParams.mockReturnValue({
      ledgerOwner: "open_ledger",
      ledgerName: "minimax",
    });
    useLocation.mockReturnValue({
      pathname: "/ledger/open_ledger/minimax/journal",
    });
    useQuery.mockReturnValue({
      data: {
        getLedger: {
          id: "open_ledger/minimax",
          name: "minimax",
          options: {},
          favaOptions: {},
        },
      },
      loading: false,
      error: undefined,
      refetch: vi.fn(),
    });
  });

  afterEach(cleanup);

  it.each(["time", "account", "filter"])(
    "hides the old outlet while a new %s scope loads, including the first navigation after hydration",
    (key) => {
      state.isLoading = true;
      state.location.search = { [key]: "new scope" };

      render(<LedgerLayout />);

      expect(screen.queryByTestId("ledger-outlet")).not.toBeInTheDocument();
      expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
      expect(screen.getByRole("main")).toHaveAttribute("aria-busy", "true");
    },
  );

  it("renders the outlet once the router is idle", () => {
    render(<LedgerLayout />);

    expect(screen.getByTestId("ledger-outlet")).toBeInTheDocument();
    expect(screen.getByRole("main")).not.toHaveAttribute("aria-busy");
  });

  it("lets the skip link focus the scroll pane inside the main landmark", () => {
    render(<LedgerLayout />);

    const main = screen.getByRole("main");
    const pane = document.getElementById(MAIN_CONTENT_ID);
    expect(main).not.toHaveAttribute("tabindex");
    expect(main).toContainElement(pane);
    expect(pane).toHaveAttribute(
      "data-scroll-restoration-id",
      "ledger-content",
    );
    expect(pane).toHaveAttribute("tabindex", "-1");

    fireEvent.click(screen.getByRole("link", { name: "Skip to main content" }));
    expect(pane).toHaveFocus();
  });

  it("reserves space in the scroll pane only for a pinned Journal heading", () => {
    render(<LedgerLayout />);

    expect(document.getElementById(MAIN_CONTENT_ID)).toHaveClass(
      "has-[[data-pinned-journal-heading]]:has-[.journal:focus-within]:scroll-pt-12",
    );
  });

  it("lets the rendered ledger outlet flow across print pages and hides the chrome", () => {
    expect(
      readFileSync(resolve(process.cwd(), "src/style.css"), "utf8"),
    ).toContain(
      '@import "./common/components/ledger-layout/ledger-print.css";',
    );
    render(<LedgerLayout />);
    const outlet = screen.getByTestId("ledger-outlet");
    const scroller = outlet.closest(
      '[data-scroll-restoration-id="ledger-content"]',
    );
    const shell = outlet.closest("[data-ledger-layout]");
    expect(scroller).toBeInTheDocument();
    expect(shell).toBeInTheDocument();

    const style = document.createElement("style");
    style.textContent = printStyles;
    document.head.append(style);
    try {
      const print = style.sheet?.cssRules[0] as CSSMediaRule;
      expect(print.conditionText).toBe("print");
      // jsdom does not emulate print media. Activate only its declarations
      // and match them against the actual shell DOM.
      style.textContent = Array.from(
        print.cssRules,
        (rule) => rule.cssText,
      ).join("\n");
      expect(getComputedStyle(scroller!)).toMatchObject({
        display: "block",
        height: "auto",
        overflow: "visible",
      });
      expect(getComputedStyle(shell!).minHeight).toBe("0");
      expect(getComputedStyle(screen.getByRole("main")).display).toBe("block");
      expect(screen.getByText("sidebar")).not.toBeVisible();
      expect(screen.getByText("ledger controls")).not.toBeVisible();
      expect(outlet).toBeVisible();
    } finally {
      style.remove();
    }
  });

  // w31-routine/711. The scroll pane is the only part of the shell on paper.
  it("prints above the page that it could not be refreshed", () => {
    render(<LedgerLayout />);
    const line = screen.getByText(/^This printout may be out of date/);
    expect(document.getElementById(MAIN_CONTENT_ID)).toContainElement(line);
    expect(
      line.compareDocumentPosition(screen.getByTestId("ledger-outlet")),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it.each(["search", "type", "query", "groupBy"])(
    "retains the mounted outlet while local %s state changes",
    (key) => {
      const { rerender } = render(<LedgerLayout />);
      const outlet = screen.getByTestId("ledger-outlet");
      state.isLoading = true;
      state.location.search = { [key]: "local value" };
      rerender(<LedgerLayout />);

      expect(screen.getByTestId("ledger-outlet")).toBe(outlet);
      expect(screen.queryByRole("status")).not.toBeInTheDocument();
      expect(screen.getByRole("main")).not.toHaveAttribute("aria-busy");
    },
  );

  it.each([
    "/ledger/open_ledger/other/journal",
    "/ledger/open_ledger/minimax/balance-sheet",
  ])("hides the old outlet while navigating to %s", (destination) => {
    state.isLoading = true;
    state.location.pathname = destination;
    render(<LedgerLayout />);
    expect(screen.queryByTestId("ledger-outlet")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveAttribute("aria-busy", "true");
  });

  it.each(["%20", "+"])(
    "hydrates the existing outlet during canonicalization of a %s date range URL",
    async (space) => {
      const path = "/ledger/open_ledger/minimax";
      const time = new URLSearchParams(
        `time=2026-02-01${space}-${space}2026-03-31`,
      ).get("time");
      state.matches = [{ pathname: `${path}/`, search: { time } }];
      state.location = { pathname: path, search: { time } };
      const container = document.createElement("div");
      document.body.appendChild(container);
      container.innerHTML = renderToString(<LedgerLayout />);
      const outlet = container.querySelector('[data-testid="ledger-outlet"]');
      state.isLoading = true;
      const onRecoverableError = vi.fn();
      const root = hydrateRoot(container, <LedgerLayout />, {
        onRecoverableError,
      });
      try {
        await act(async () => {});
        expect(container.querySelector('[data-testid="ledger-outlet"]')).toBe(
          outlet,
        );
        expect(onRecoverableError).not.toHaveBeenCalled();
      } finally {
        await act(async () => root.unmount());
        container.remove();
      }
    },
  );
});

/**
 * A successful write evicts the cached ledger and it reloads. The layout must
 * keep the same ledger's page mounted meanwhile — replacing it unmounted the
 * page and dropped keyboard focus to the body (w4/238).
 */
describe("LedgerLayout while its ledger reloads", () => {
  const ledger = (fullName: string) => ({
    id: fullName,
    name: fullName.split("/")[1],
    fullName,
    options: {},
    favaOptions: {},
  });

  beforeEach(() => {
    const pathname = "/ledger/open_ledger/minimax/accounts";
    const state = {
      isLoading: false,
      location: { pathname, search: {} },
      matches: [{ pathname, search: {} }],
    };
    useRouterState.mockImplementation(
      ({ select }: { select: (s: unknown) => unknown }) =>
        select({ ...state, pendingMatches: [state.location] }),
    );
    useParams.mockReturnValue({
      ledgerOwner: "open_ledger",
      ledgerName: "minimax",
    });
    useLocation.mockReturnValue({ pathname });
  });
  afterEach(cleanup);

  it("keeps the mounted page through a same-ledger reload", () => {
    useQuery.mockReturnValue({
      data: { getLedger: ledger("open_ledger/minimax") },
      loading: false,
      refetch: vi.fn(),
    });
    const { rerender } = render(<LedgerLayout />);
    const outlet = screen.getByTestId("ledger-outlet");

    useQuery.mockReturnValue({
      data: undefined,
      previousData: { getLedger: ledger("open_ledger/minimax") },
      loading: true,
      refetch: vi.fn(),
    });
    rerender(<LedgerLayout />);
    expect(screen.getByTestId("ledger-outlet")).toBe(outlet);
  });

  it("never shows another ledger's data while switching", () => {
    useQuery.mockReturnValue({
      data: undefined,
      previousData: { getLedger: ledger("open_ledger/other") },
      loading: true,
      refetch: vi.fn(),
    });
    render(<LedgerLayout />);
    expect(screen.queryByTestId("ledger-outlet")).not.toBeInTheDocument();
    expect(screen.getByTestId("ledger-loading")).toBeInTheDocument();
  });
});

/**
 * Choosing another commit keeps the Version History workspace mounted with
 * its loaded pages; leaving it for another page still hides the old outlet
 * (w4/246).
 */
describe("LedgerLayout commit selection", () => {
  const commit = (sha: string) => ({
    routeId: "/ledger/$ledgerOwner/$ledgerName/commit/$commitSha",
    pathname: `/ledger/open_ledger/minimax/commit/${sha}`,
    search: {},
  });

  beforeEach(() => {
    useParams.mockReturnValue({
      ledgerOwner: "open_ledger",
      ledgerName: "minimax",
    });
    useLocation.mockReturnValue({ pathname: commit("aaa").pathname });
    useQuery.mockReturnValue({
      data: {
        getLedger: {
          id: "open_ledger/minimax",
          name: "minimax",
          fullName: "open_ledger/minimax",
          options: {},
          favaOptions: {},
        },
      },
      loading: false,
      refetch: vi.fn(),
    });
  });
  afterEach(cleanup);

  const pendingTo = (next: {
    routeId: string;
    pathname: string;
    search: object;
  }) =>
    useRouterState.mockImplementation(
      ({ select }: { select: (s: unknown) => unknown }) =>
        select({
          isLoading: true,
          location: next,
          matches: [commit("aaa")],
          pendingMatches: [next],
        }),
    );

  it("keeps the workspace while another commit loads", () => {
    pendingTo(commit("bbb"));
    render(<LedgerLayout />);
    expect(screen.getByTestId("ledger-outlet")).toBeInTheDocument();
  });

  it("keeps the workspace across uppercase commit and Files URLs", () => {
    const upperCommit = {
      routeId: "/ledger/$ledgerOwner/$ledgerName/commit/$commitSha",
      pathname: "/LEDGER/open_ledger/minimax/COMMIT/aaa",
      search: {},
    };
    useLocation.mockReturnValue({ pathname: upperCommit.pathname });
    useRouterState.mockImplementation(
      ({ select }: { select: (s: unknown) => unknown }) =>
        select({
          isLoading: true,
          location: commit("bbb"),
          matches: [upperCommit],
          pendingMatches: [commit("bbb")],
        }),
    );
    const { unmount } = render(<LedgerLayout />);
    expect(screen.getByTestId("ledger-outlet")).toBeInTheDocument();
    unmount();

    const upperFile = {
      routeId: "/ledger/$ledgerOwner/$ledgerName/files/blob/$",
      pathname: "/LEDGER/Open_Ledger/Minimax/FILES/BLOB/main/a.bean",
      search: {},
    };
    const nextFile = {
      routeId: "/ledger/$ledgerOwner/$ledgerName/files/blob/$",
      pathname: "/ledger/open_ledger/minimax/files/blob/main/b.bean",
      search: {},
    };
    useLocation.mockReturnValue({ pathname: upperFile.pathname });
    useRouterState.mockImplementation(
      ({ select }: { select: (s: unknown) => unknown }) =>
        select({
          isLoading: true,
          location: nextFile,
          matches: [upperFile],
          pendingMatches: [nextFile],
        }),
    );
    render(<LedgerLayout />);
    expect(screen.getByTestId("ledger-outlet")).toBeInTheDocument();
  });

  it("still hides it when leaving for another page", () => {
    pendingTo({
      routeId: "/ledger/$ledgerOwner/$ledgerName/journal",
      pathname: "/ledger/open_ledger/minimax/journal",
      search: {},
    });
    render(<LedgerLayout />);
    expect(screen.queryByTestId("ledger-outlet")).not.toBeInTheDocument();
  });
});
