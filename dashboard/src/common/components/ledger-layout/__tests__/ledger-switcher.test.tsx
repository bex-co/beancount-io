import { matchesViewport } from "@/test/viewport-media";
import type { ReactNode } from "react";
import {
  fireEvent,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as apolloClient from "@apollo/client/react";
import type { ListLedgersQuery } from "@/graphql/definitions";
import { LedgerSwitcher } from "../ledger-switcher";
import { SidebarProvider, useSidebar } from "@/common/components/ui/sidebar";
import { compileAppCss, parseRules } from "@/test/tailwind";

const { mockNavigate } = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useNavigate: () => mockNavigate,
}));

vi.mock("@apollo/client/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@apollo/client/react")>()),
  useApolloClient: vi.fn(),
  useMutation: vi.fn(),
  useQuery: vi.fn(),
}));

vi.mock("@/common/components/authenticated", () => ({
  Authenticated: ({ children }: { children: ReactNode }) => children,
}));

vi.mock("@/common/providers/react-native-bridge-provider", () => ({
  useReactNativeContext: () => ({ isReactNative: false }),
}));

function makeLedgers(count: number): ListLedgersQuery["listLedgers"] {
  return Array.from({ length: count }, (_, index) => {
    const name = `ledger-${index + 1}`;
    return {
      __typename: "Ledger" as const,
      id: `open_ledger/${name}`,
      name,
      fullName: `open_ledger/${name}`,
      httpUrl: `https://example.com/open_ledger/${name}`,
      sshUrl: `git@example.com:open_ledger/${name}`,
      private: false,
      empty: false,
      size: 0,
      createdAt: "2026-01-01T00:00:00.000Z",
      updatedAt: "2026-01-01T00:00:00.000Z",
      description: null,
      permissions: {
        __typename: "Permission" as const,
        admin: true,
        pull: true,
        push: true,
      },
    };
  });
}

function MobileDrawerProbe() {
  const { openMobile, setOpenMobile, isMobile } = useSidebar();
  return (
    <div>
      <div data-testid="is-mobile">{isMobile ? "mobile" : "desktop"}</div>
      <div data-testid="open-mobile">{openMobile ? "open" : "closed"}</div>
      <button type="button" onClick={() => setOpenMobile(true)}>
        Open drawer
      </button>
    </div>
  );
}

describe("LedgerSwitcher", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: matchesViewport(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1440,
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      data: { listLedgers: makeLedgers(20) },
      loading: false,
    } as ReturnType<typeof apolloClient.useQuery>);
    vi.mocked(apolloClient.useMutation).mockReturnValue([
      vi.fn(),
      { loading: false },
    ] as unknown as ReturnType<typeof apolloClient.useMutation>);
  });

  it("centers the fixed-size logo within the collapsed rail (w5/1544)", async () => {
    await render(
      <SidebarProvider defaultOpen={false}>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
        />
      </SidebarProvider>,
    );
    const logo = document.querySelector('img[src="/lgasset/logo-64.png"]')!;
    const box = logo.parentElement!;
    const row = box.closest("a")!.parentElement!;
    const rules = parseRules(
      await compileAppCss([...box.classList, ...row.classList]),
    );
    expect(rules.get("rail:size-[32px]")).toMatch(/width:\s*32px/);
    expect(rules.get("rail:justify-center")).toMatch(
      /justify-content:\s*center/,
    );
    expect(box).toHaveClass("pointer-coarse:rail:size-8");
    expect(logo).toHaveClass("size-full");
  });

  it("opens the switcher on the first activation after hydration", async () => {
    const user = userEvent.setup();
    const router = await switcherRouter();
    const ui = (
      <RouterContextProvider router={router}>
        <SidebarProvider>
          <LedgerSwitcher
            currentLedgerId="open_ledger/ledger-1"
            currentLedgerName="ledger-1"
          />
        </SidebarProvider>
      </RouterContextProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const trigger = within(container).getByRole("combobox", {
      name: "ledger-1 — switch ledger",
    });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    renderComponent(ui, { container, hydrate: true, onRecoverableError });
    expect(trigger).toBeEnabled();
    await user.click(trigger);
    expect(
      screen.getByRole("dialog", { name: "Select a ledger" }),
    ).toBeVisible();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("finds and opens a ledger from the second catalog page", async () => {
    const ledgers = makeLedgers(31);
    const readPage = vi.fn().mockResolvedValue({
      data: { listLedgers: ledgers.slice(30) },
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      client: { query: readPage },
      data: { listLedgers: ledgers.slice(0, 30) },
      loading: false,
    } as unknown as ReturnType<typeof apolloClient.useQuery>);
    const user = userEvent.setup();
    const router = await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
        />
      </SidebarProvider>,
    );
    await user.click(
      screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
    );
    await user.type(
      screen.getByRole("combobox", { name: /search ledgers/i }),
      "ledger-31",
    );
    await user.click(await screen.findByRole("option", { name: /ledger-31/ }));
    expect(readPage).toHaveBeenCalledWith(
      expect.objectContaining({
        variables: { page: 2, limit: 30 },
      }),
    );
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ledger/open_ledger/ledger-31/journal",
      ),
    );
  });

  // The router matches routes case-insensitively, so switching ledgers from
  // an uppercase URL keeps the page it is on (as in #345).
  it("keeps the page when switching from an uppercase ledger URL", async () => {
    const user = userEvent.setup();
    const router = await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
        />
      </SidebarProvider>,
      "/LEDGER/open_ledger/ledger-1/JOURNAL",
    );
    expect(
      router.state.matches.some((match) => match.routeId.endsWith("/journal")),
    ).toBe(true);

    await user.click(
      screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
    );
    await user.click(
      await screen.findByRole("option", {
        name: (_, element) =>
          element.getAttribute("data-value") ===
          "open_ledger/ledger-2 ledger-2",
      }),
    );

    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ledger/open_ledger/ledger-2/JOURNAL",
      ),
    );
  });

  it("scrolls ledger results while keeping global actions outside the list", async () => {
    const user = userEvent.setup();
    await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
          currentLedgerFullName="open_ledger/ledger-1"
        />
      </SidebarProvider>,
    );

    await user.click(
      screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
    );

    expect(
      screen.getByRole("combobox", { name: /search ledgers/i }),
    ).toBeInTheDocument();

    const ledgerList = await screen.findByRole("listbox");
    const createButton = screen.getByRole("button", { name: "Create Ledger" });
    const manageLink = screen.getByRole("link", {
      name: "Manage your Beancount ledgers",
    });

    expect(ledgerList).toHaveClass(
      "min-h-0",
      "flex-1",
      "max-h-[300px]",
      "overflow-y-auto",
    );
    expect(ledgerList).not.toContainElement(createButton);
    expect(ledgerList).not.toContainElement(manageLink);
    expect(createButton.parentElement).toHaveClass(
      "shrink-0",
      "border-t",
      "bg-popover",
    );
  });

  it("marks only the ledger in use as current, including after filtering", async () => {
    const user = userEvent.setup();
    await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-2"
          currentLedgerName="ledger-2"
          currentLedgerFullName="open_ledger/ledger-2"
        />
      </SidebarProvider>,
      "/ledger/open_ledger/ledger-2/journal",
    );

    await user.click(
      screen.getByRole("combobox", { name: "ledger-2 — switch ledger" }),
    );
    await screen.findByRole("listbox");
    const currentRows = () =>
      screen
        .getAllByRole("option")
        .filter((option) => option.hasAttribute("aria-current"))
        .map((option) => option.getAttribute("data-value"));

    // cmdk highlights the first row (the owner) with aria-selected; that is
    // not the current ledger.
    expect(currentRows()).toEqual(["open_ledger/ledger-2 ledger-2"]);

    await user.type(
      screen.getByRole("combobox", { name: /search ledgers/i }),
      "ledger-2",
    );
    await waitFor(() => {
      expect(currentRows()).toEqual(["open_ledger/ledger-2 ledger-2"]);
    });
  });

  it("shows and announces each owner when a search finds same-named ledgers", async () => {
    const owners = ["alice-synth", "zed-synth"];
    const listLedgers = makeLedgers(2).map((ledger, index) => ({
      ...ledger,
      id: `${owners[index]}/household`,
      fullName: `${owners[index]}/household`,
      name: "household",
      private: true,
    }));
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      data: { listLedgers },
      loading: false,
    } as ReturnType<typeof apolloClient.useQuery>);
    const user = userEvent.setup();
    const router = await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
        />
      </SidebarProvider>,
    );
    const trigger = screen.getByRole("combobox", {
      name: "ledger-1 — switch ledger",
    });
    await user.click(trigger);
    const picker = within(
      screen.getByRole("dialog", { name: "Select a ledger" }),
    );
    const search = picker.getByRole("combobox");
    for (const owner of owners) {
      expect(
        picker.getByRole("option", { name: `Go to ${owner}'s account` }),
      ).toBeVisible();
    }

    await user.type(search, "house");
    expect(picker.getAllByRole("option")).toHaveLength(2);
    for (const owner of owners) {
      const option = picker.getByRole("option", {
        name: `household, ${owner}, Private`,
      });
      expect(within(option).getByText(owner)).toBeVisible();
      expect(within(option).getByText(owner)).toHaveAttribute("dir", "auto");
      expect(option).toHaveAttribute(
        "href",
        `/ledger/${owner}/household/journal`,
      );
    }

    await user.keyboard("{End}{Enter}");
    await waitFor(() =>
      expect(router.state.location.pathname).toBe(
        "/ledger/zed-synth/household/journal",
      ),
    );
    await user.click(trigger);
    expect(
      screen.getByRole("option", { name: "Go to alice-synth's account" }),
    ).toBeVisible();
  });

  it("closes the narrow sidebar drawer after selecting another ledger", async () => {
    const user = userEvent.setup();
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 390,
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue({
      data: {
        listLedgers: makeLedgers(2).concat([
          {
            ...makeLedgers(1)[0],
            id: "open_ledger/minimax",
            name: "minimax",
            fullName: "open_ledger/minimax",
          },
        ]),
      },
      loading: false,
    } as ReturnType<typeof apolloClient.useQuery>);

    const router = await render(
      <SidebarProvider>
        <MobileDrawerProbe />
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
          currentLedgerFullName="open_ledger/ledger-1"
        />
      </SidebarProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId("is-mobile")).toHaveTextContent("mobile");
    });

    await user.click(screen.getByRole("button", { name: "Open drawer" }));
    expect(screen.getByTestId("open-mobile")).toHaveTextContent("open");

    await user.click(
      screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
    );
    const destination = await screen.findByRole("option", {
      name: (_, element) =>
        element.getAttribute("data-value") === "open_ledger/minimax minimax",
    });
    await user.click(destination);

    await waitFor(() => {
      expect(router.state.location.pathname).toBe(
        "/ledger/open_ledger/minimax/journal",
      );
      expect(screen.getByTestId("open-mobile")).toHaveTextContent("closed");
    });
  });

  /** A failed ledger read is not "no ledgers found" (w4/275). */
  // An input method's Escape cancels its composition; it must not close the
  // switcher and drop the search (w4/318).
  it.each([
    { isComposing: true, keyCode: 27 },
    { isComposing: false, keyCode: 229 },
  ])(
    "keeps the search open for a composing Escape (%o), then closes on an ordinary one",
    async (composing) => {
      const user = userEvent.setup();
      await render(
        <SidebarProvider>
          <LedgerSwitcher
            currentLedgerId="open_ledger/ledger-1"
            currentLedgerName="ledger-1"
            currentLedgerFullName="open_ledger/ledger-1"
          />
        </SidebarProvider>,
      );
      const opener = screen.getByRole("combobox", {
        name: "ledger-1 — switch ledger",
      });
      await user.click(opener);
      const search = screen.getByRole("combobox", { name: /search ledgers/i });
      await user.type(search, "ledger-1");

      fireEvent.keyDown(search, { key: "Escape", ...composing });
      expect(search).toBeInTheDocument();
      expect(search).toHaveValue("ledger-1");
      expect(opener).toHaveAttribute("aria-expanded", "true");

      fireEvent.keyDown(search, { key: "Escape", keyCode: 27 });
      await waitFor(() =>
        expect(opener).toHaveAttribute("aria-expanded", "false"),
      );
      expect(
        screen.queryByRole("combobox", { name: /search ledgers/i }),
      ).toBeNull();
    },
  );

  // Create Ledger closed on one Escape with a typed name and description
  // (w2/134); the switcher's copy asks as the /ledger sidebar's does.
  it("asks before Create Ledger discards what was typed", async () => {
    const user = userEvent.setup();
    await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
          currentLedgerFullName="open_ledger/ledger-1"
        />
      </SidebarProvider>,
    );
    const createDialog = () =>
      screen.queryByRole("dialog", { name: "Create New Ledger" });
    const confirm = () =>
      screen.queryByRole("dialog", { name: "Discard what you typed?" });
    const switcher = screen.getByRole("combobox", {
      name: "ledger-1 — switch ledger",
    });
    const openCreate = async () => {
      await user.click(switcher);
      await user.click(
        await screen.findByRole("button", { name: "Create Ledger" }),
      );
      expect(await screen.findByLabelText("Ledger Name")).toHaveValue(
        "my-book",
      );
    };

    // Untouched, it closes at once.
    await openCreate();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(createDialog()).toBeNull());
    expect(confirm()).toBeNull();
    await waitFor(() => expect(switcher).toHaveFocus());

    await openCreate();
    await user.type(
      screen.getByLabelText("Description (Optional)"),
      "Household books",
    );
    await user.keyboard("{Escape}");
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(confirm()).toBeNull());
    expect(screen.getByLabelText("Description (Optional)")).toHaveValue(
      "Household books",
    );

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    await waitFor(() => expect(createDialog()).toBeNull());
    await waitFor(() => expect(switcher).toHaveFocus());
  });

  it("does not focus the former switcher when creation navigates to the new ledger", async () => {
    const user = userEvent.setup();
    const create = vi.fn().mockResolvedValue({
      data: { createLedger: { id: "open_ledger/my-book" } },
    });
    vi.mocked(apolloClient.useMutation).mockReturnValue([
      create,
      { loading: false },
    ] as unknown as ReturnType<typeof apolloClient.useMutation>);
    await render(
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
          currentLedgerFullName="open_ledger/ledger-1"
        />
      </SidebarProvider>,
    );
    const switcher = screen.getByRole("combobox", {
      name: "ledger-1 — switch ledger",
    });
    await user.click(switcher);
    await user.click(
      await screen.findByRole("button", { name: "Create Ledger" }),
    );
    const dialog = await screen.findByRole("dialog", {
      name: "Create New Ledger",
    });
    await waitFor(() =>
      expect(dialog.contains(document.activeElement)).toBe(true),
    );

    const focus = vi.spyOn(switcher, "focus");
    await user.click(screen.getByTestId("ledger-form-submit"));
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
    expect(create).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith({
      to: "/ledger/open_ledger/my-book",
    });
    expect(focus).not.toHaveBeenCalled();
  });

  describe("failed ledger read", () => {
    const view = () => (
      <SidebarProvider>
        <LedgerSwitcher
          currentLedgerId="open_ledger/ledger-1"
          currentLedgerName="ledger-1"
          currentLedgerFullName="open_ledger/ledger-1"
        />
      </SidebarProvider>
    );

    it("says the read failed and retries once, keeping search focus and text", async () => {
      const refetch = vi.fn().mockResolvedValue({});
      vi.mocked(apolloClient.useQuery).mockReturnValue({
        data: undefined,
        loading: false,
        error: new Error("Failed to fetch"),
        refetch,
      } as unknown as ReturnType<typeof apolloClient.useQuery>);
      const user = userEvent.setup();
      await render(view());
      await user.click(
        screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
      );
      const search = screen.getByRole("combobox", { name: /search ledgers/i });
      await user.type(search, "qa");

      expect(await screen.findByRole("alert")).toBeInTheDocument();
      expect(screen.queryByText(/no ledgers found/i)).toBeNull();
      const retry = screen.getByRole("button", { name: "Try Again" });
      retry.focus();
      await user.keyboard("{Enter}");
      expect(refetch).toHaveBeenCalledTimes(1);
      expect(search).toHaveFocus();
      expect(search).toHaveValue("qa");
    });

    it("keeps a successful empty result as no ledgers found", async () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue({
        data: { listLedgers: [] },
        loading: false,
        error: undefined,
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof apolloClient.useQuery>);
      const user = userEvent.setup();
      await render(view());
      await user.click(
        screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
      );
      expect(await screen.findByText(/no ledgers found/i)).toBeInTheDocument();
      expect(screen.queryByRole("alert")).toBeNull();
    });

    it("keeps cached ledgers listed when only a refresh fails", async () => {
      vi.mocked(apolloClient.useQuery).mockReturnValue({
        data: { listLedgers: makeLedgers(2) },
        loading: false,
        error: new Error("Failed to fetch"),
        refetch: vi.fn(),
      } as unknown as ReturnType<typeof apolloClient.useQuery>);
      const user = userEvent.setup();
      await render(view());
      await user.click(
        screen.getByRole("combobox", { name: "ledger-1 — switch ledger" }),
      );
      expect((await screen.findAllByRole("option")).length).toBeGreaterThan(0);
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });
});

async function switcherRouter(
  initialEntry = "/ledger/open_ledger/ledger-1/journal",
) {
  const root = createRootRoute();
  const routes = [
    "/ledger",
    "/ledger/$username",
    "/ledger/$ledgerOwner/$ledgerName/journal",
  ].map((path) => createRoute({ getParentRoute: () => root, path }));
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({
      initialEntries: [initialEntry],
    }),
    isServer: false,
  });
  await router.load();
  return router;
}

async function render(ui: ReactNode, initialEntry?: string) {
  const router = await switcherRouter(initialEntry);
  renderComponent(
    <RouterContextProvider router={router}>{ui}</RouterContextProvider>,
  );
  return router;
}
