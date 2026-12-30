import { matchesViewport } from "@/test/viewport-media";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createRef } from "react";
import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { en, de } from "@/i18n/locales";
import {
  act,
  cleanup,
  render as renderComponent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { UserAvatarButton, UserNav } from "../user-nav";
import * as apolloClient from "@apollo/client/react";
import {
  createMockQueryResult,
  type GetCurrentUserQueryResult,
} from "@/test/apollo-test-utils";

// Mock dependencies
const mockSetTheme = vi.fn();

vi.mock("@apollo/client/react", () => ({
  useQuery: vi.fn(),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useTheme: () => ({
    theme: "system",
    setTheme: mockSetTheme,
  }),
}));

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.unmock("@/i18n");

const originalWidth = window.innerWidth;
const viewportListeners = new Set<() => void>();

function setViewport(width: number) {
  window.innerWidth = width;
  viewportListeners.forEach((listener) => listener());
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.innerWidth = originalWidth;
  viewportListeners.clear();
});

describe("UserNav", () => {
  const mockUser = {
    __typename: "UserProfileResponse" as const,
    id: "user-1",
    username: "testuser",
    email: "test@example.com",
    firstName: "Test",
    lastName: "User",
    fullName: "Test User",
    bio: null,
    location: null,
    website: null,
    avatarUrl: null,
    followersCount: 0,
    followingCount: 0,
    starredReposCount: 0,
    created: new Date().toISOString(),
    updated: new Date().toISOString(),
  };

  beforeEach(() => {
    vi.clearAllMocks();
    window.innerWidth = 1440;
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        get matches() {
          return matchesViewport(query);
        },
        addEventListener: (_: string, listener: () => void) =>
          viewportListeners.add(listener),
        removeEventListener: (_: string, listener: () => void) =>
          viewportListeners.delete(listener),
      })),
    );
    vi.mocked(apolloClient.useQuery).mockReturnValue(
      createMockQueryResult({
        data: { userProfile: mockUser },
        loading: false,
      }),
    );
  });

  it("should show loading state when data is loading", async () => {
    const mockQueryResult: GetCurrentUserQueryResult = createMockQueryResult({
      data: undefined,
      loading: true,
      error: undefined,
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue(mockQueryResult);

    await render(<UserNav />);

    // Should show loading skeleton instead of dropdown
    const loadingElement = document.querySelector(".animate-pulse");
    expect(loadingElement).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("opens the user menu on the first activation after hydration", async () => {
    const user = userEvent.setup();
    const { router, localization } = await userNavContext();
    const ui = (
      <RouterContextProvider router={router}>
        <LocalizationProvider localization={localization}>
          <UserNav />
        </LocalizationProvider>
      </RouterContextProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const trigger = within(container).getByRole("button", {
      name: "User menu",
    });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    renderComponent(ui, { container, hydrate: true, onRecoverableError });
    expect(trigger).toBeEnabled();
    await user.click(trigger);
    expect(screen.getByRole("menuitem", { name: "Settings" })).toBeVisible();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("should render dropdown menu with all items", async () => {
    const mockQueryResult: GetCurrentUserQueryResult = createMockQueryResult({
      data: {
        userProfile: mockUser,
      },
      loading: false,
      error: undefined,
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue(mockQueryResult);

    const user = userEvent.setup();
    await render(<UserNav />);

    const trigger = screen.getByRole("button", {
      name: "User menu",
      expanded: false,
    });
    await user.click(trigger);

    await waitFor(() => {
      expect(screen.getByText("Settings")).toBeInTheDocument();
      expect(screen.getByText("Stars")).toBeInTheDocument();
      expect(screen.getByText("Theme")).toBeInTheDocument();
      expect(screen.getByText(en["auth.logout"])).toBeInTheDocument();
    });
  });

  it.each([
    ["Settings", "/settings"],
    ["Stars", "/ledger/testuser?tab=starred"],
  ])(
    "links %s without taking the current tab on a modified click",
    async (name, href) => {
      const user = userEvent.setup();
      const { router } = await render(<UserNav />);
      const trigger = screen.getByRole("button", { name: "User menu" });
      for (const modifier of ["Meta", "Control"] as const) {
        await user.click(trigger);
        const link = await screen.findByRole("menuitem", { name });
        expect(link).toHaveAttribute("href", href);
        await user.keyboard(`{${modifier}>}`);
        await user.click(link);
        await user.keyboard(`{/${modifier}}`);
        expect(router.state.location.href).toBe(source);
        if (screen.queryByRole("menu")) await user.keyboard("{Escape}");
      }
      trigger.focus();
      await user.keyboard("{ArrowDown}");
      const item = await screen.findByRole("menuitem", { name });
      item.focus();
      await user.keyboard("{Enter}");
      await waitFor(() => {
        expect(router.state.location.href).toBe(href);
        expect(trigger).toHaveAttribute("aria-expanded", "false");
      });
    },
  );

  it("tells the sign-out page that its own Logout item was pressed", async () => {
    const user = userEvent.setup();
    const { router } = await render(<UserNav />);
    await user.click(screen.getByRole("button", { name: "User menu" }));

    await user.click(await screen.findByRole("menuitem", { name: "Logout" }));

    await waitFor(() =>
      expect(router.state.location).toMatchObject({
        pathname: "/auth/logout",
        state: { signOut: true },
      }),
    );
  });

  it("should not navigate to stars if username is missing", async () => {
    const userWithoutUsername = {
      ...mockUser,
      username: "",
    };

    const mockQueryResult: GetCurrentUserQueryResult = createMockQueryResult({
      data: {
        userProfile: userWithoutUsername,
      },
      loading: false,
      error: undefined,
    });
    vi.mocked(apolloClient.useQuery).mockReturnValue(mockQueryResult);

    const user = userEvent.setup();
    const { router } = await render(<UserNav />);

    const trigger = screen.getByRole("button", {
      name: "User menu",
      expanded: false,
    });
    await user.click(trigger);

    const starsLink = await screen.findByText("Stars");
    await user.click(starsLink);

    await waitFor(() => {
      expect(router.state.location.href).toBe(source);
    });
  });

  it.each([1440, 390])(
    "keeps the action name independent of profile resolution and username changes at %ipx",
    async (width) => {
      setViewport(width);
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createMockQueryResult({ loading: true }),
      );
      const { rerender } = await render(<UserNav />);
      expect(screen.queryByRole("button")).not.toBeInTheDocument();
      expect(document.querySelector(".animate-pulse")).toBeInTheDocument();

      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createMockQueryResult({
          data: { userProfile: { ...mockUser, username: "zoe" } },
          loading: false,
        }),
      );
      rerender(<UserNav />);
      const label = width < 768 ? en["common.settings"] : en["common.userMenu"];
      expect(
        screen.getByRole(width < 768 ? "link" : "button", { name: label }),
      ).toHaveTextContent("Z");

      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createMockQueryResult({
          data: { userProfile: { ...mockUser, username: "beta" } },
          loading: false,
        }),
      );
      rerender(<UserNav />);
      expect(
        screen.getByRole(width < 768 ? "link" : "button", { name: label }),
      ).toHaveTextContent("B");
      expect(
        screen.queryByRole("button", { name: "B" }),
      ).not.toBeInTheDocument();
    },
  );

  it.each([1440, 390])(
    "names the fallback avatar action without a resolved profile at %ipx",
    async (width) => {
      setViewport(width);
      vi.mocked(apolloClient.useQuery).mockReturnValue(
        createMockQueryResult({ loading: false }),
      );
      await render(<UserNav />);

      expect(
        screen.getByRole(width < 768 ? "link" : "button", {
          name: width < 768 ? en["common.settings"] : en["common.userMenu"],
        }),
      ).toHaveTextContent("U");
    },
  );

  it("opens the named desktop Radix menu with Enter and restores trigger focus after Escape", async () => {
    const user = userEvent.setup();
    await render(<UserNav />);
    const trigger = screen.getByRole("button", { name: "User menu" });
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    trigger.focus();

    await user.keyboard("{Enter}");

    const menu = await screen.findByRole("menu");
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(trigger).toHaveAttribute("aria-controls", menu.id);
    expect(
      screen.getByRole("menuitem", { name: "Settings" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("menuitem", { name: /Language/ }),
    ).toBeInTheDocument();

    await user.keyboard("{Escape}");

    await waitFor(() => {
      expect(trigger).toHaveAttribute("aria-expanded", "false");
      expect(trigger).toHaveFocus();
    });
  });

  it("navigates directly to settings from the named narrow action using Enter", async () => {
    setViewport(390);
    const user = userEvent.setup();
    const { router } = await render(<UserNav />);
    const trigger = screen.getByRole("link", { name: "Settings" });
    expect(trigger).toHaveAttribute("href", "/settings");
    expect(trigger).not.toHaveAttribute("aria-haspopup");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    trigger.focus();

    await user.keyboard("{Enter}");

    await waitFor(() => expect(router.state.location.href).toBe("/settings"));
  });

  it("marks the preferred theme independently of keyboard focus", async () => {
    const user = userEvent.setup();
    await render(<UserNav />);
    screen.getByRole("button", { name: "User menu" }).focus();
    await user.keyboard("{Enter}");
    screen.getByRole("menuitem", { name: /^Theme/ }).focus();
    await user.keyboard("{ArrowRight}");
    const light = await screen.findByRole("menuitemradio", { name: "Light" });
    const system = screen.getByRole("menuitemradio", { name: "System" });
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(3);
    expect(screen.getAllByRole("menuitemradio", { checked: true })).toEqual([
      system,
    ]);
    expect(system.querySelector("svg.lucide-check")).toBeInTheDocument();
    expect(light.querySelector("svg.lucide-check")).toBeNull();
    light.focus();
    await user.keyboard("{ArrowDown}{Enter}");
    expect(mockSetTheme).toHaveBeenCalledExactlyOnceWith("dark");
  });

  it("marks the current language and gives each language name its own pronunciation", async () => {
    const user = userEvent.setup();
    await render(<UserNav />);
    screen.getByRole("button", { name: "User menu" }).focus();
    await user.keyboard("{Enter}");
    screen.getByRole("menuitem", { name: /^Language/ }).focus();
    await user.keyboard("{ArrowRight}");
    const english = await screen.findByRole("menuitemradio", {
      name: "English",
    });
    expect(screen.getAllByRole("menuitemradio", { checked: true })).toEqual([
      english,
    ]);
    expect(english.querySelector("svg.lucide-check")).toBeInTheDocument();
    expect(screen.getAllByRole("menuitemradio")).toHaveLength(15);
    expect(screen.getByText("日本語")).toHaveAttribute("lang", "ja");
    expect(screen.getByText("فارسی")).toHaveAttribute("lang", "fa");
    expect(screen.getByText("فارسی")).toHaveAttribute("dir", "rtl");
  });

  it("updates the localized action during live viewport and language changes", async () => {
    const { localization } = await render(<UserNav />);
    expect(
      screen.getByRole("button", { name: en["common.userMenu"] }),
    ).toHaveTextContent("T");

    await act(() => localization.changeLanguage("de"));
    expect(
      screen.getByRole("button", { name: de["common.userMenu"] }),
    ).toHaveAttribute("aria-haspopup", "menu");
    expect(
      screen.queryByRole("button", { name: en["common.userMenu"] }),
    ).not.toBeInTheDocument();

    act(() => setViewport(390));
    const settings = screen.getByRole("link", {
      name: de["common.settings"],
    });
    expect(settings).toHaveTextContent("T");
    expect(settings).not.toHaveAttribute("aria-haspopup");

    await act(() => localization.changeLanguage("en"));
    expect(
      screen.getByRole("link", { name: en["common.settings"] }),
    ).toHaveTextContent("T");

    act(() => setViewport(1440));
    expect(
      screen.getByRole("button", { name: en["common.userMenu"] }),
    ).toHaveAttribute("aria-haspopup", "menu");
  });

  it("forwards native trigger attributes, event handlers and ref to the avatar button", async () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    const onKeyDown = vi.fn();
    const user = userEvent.setup();
    await render(
      <UserAvatarButton
        ref={ref}
        userInitial="Q"
        aria-label="Profile controls"
        id="profile-controls"
        aria-haspopup="menu"
        aria-expanded={false}
        data-state="closed"
        onClick={onClick}
        onKeyDown={onKeyDown}
        className="text-primary"
      />,
    );
    const button = screen.getByRole("button", { name: "Profile controls" });
    expect(ref.current).toBe(button);
    expect(button).toHaveAttribute("id", "profile-controls");
    expect(button).toHaveAttribute("aria-haspopup", "menu");
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(button).toHaveAttribute("data-state", "closed");
    expect(button).toHaveClass("rounded-full", "text-primary");
    expect(button).toHaveTextContent("Q");

    button.focus();
    await user.keyboard("{Enter}");

    expect(onClick).toHaveBeenCalledOnce();
    expect(onKeyDown).toHaveBeenCalledWith(
      expect.objectContaining({ key: "Enter" }),
    );
  });
});

const source = "/journal?time=2024";

async function userNavContext() {
  const localization = createLocalization();
  const root = createRootRoute();
  const routes = [
    "/journal",
    "/settings",
    "/ledger/$username",
    "/auth/logout",
  ].map((path) => createRoute({ getParentRoute: () => root, path }));
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: [source] }),
    isServer: false,
  });
  await router.load();
  return { router, localization };
}

async function render(ui: React.ReactNode) {
  const { router, localization } = await userNavContext();
  return {
    localization,
    router,
    ...renderComponent(ui, {
      wrapper: ({ children }) => (
        <RouterContextProvider router={router}>
          <LocalizationProvider localization={localization}>
            {children}
          </LocalizationProvider>
        </RouterContextProvider>
      ),
    }),
  };
}
