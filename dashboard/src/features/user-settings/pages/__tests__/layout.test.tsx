import { afterEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  Outlet,
  RouterProvider,
  Link,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { compileAppCss } from "@/test/tailwind";
import { SettingsLayout } from "../layout";

const mockReactNative = vi.hoisted(() => ({ isReactNative: false }));
vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.unmock("@/i18n");

vi.mock("@/common/components/billing/failed-renewal-banner", () => ({
  FailedRenewalBanner: ({ onBilling }: { onBilling?: boolean }) =>
    onBilling ? <p>reads what Billing reads</p> : null,
}));
vi.mock("@/common/components/billing/billing-status-banner", () => ({
  BillingStatusBanner: () => null,
}));
vi.mock(
  "@/common/providers/react-native-bridge-provider/react-native-bridge-context",
  () => ({ useReactNativeContext: () => mockReactNative }),
);

const journalUrl = "/ledger/alice/books/journal?time=2016";
const settingsPages = [
  ["general", "General"],
  ["billing", "Billing"],
  ["ssh-keys", "SSH Keys"],
  ["api-keys", "Personal access tokens"],
  ["danger-zone", "Danger Zone"],
];

afterEach(() => {
  mockReactNative.isReactNative = false;
  vi.mocked(Element.prototype.scrollIntoView).mockClear();
});

/** The elements `scrollIntoView` was called on, in order. */
const revealed = () =>
  vi.mocked(Element.prototype.scrollIntoView).mock.contexts as Element[];

async function setup(entry = "/settings/general") {
  const root = createRootRoute({ component: Outlet });
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/settings",
    component: SettingsLayout,
  });
  const pages = settingsPages.map(([path, label]) =>
    createRoute({
      getParentRoute: () => settings,
      path,
      component: () => <h1>{label} settings</h1>,
    }),
  );
  const dashboard = createRoute({
    getParentRoute: () => root,
    path: "/ledger",
    component: () => <h1>Dashboard</h1>,
  });
  const journal = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/journal",
    component: () => (
      <>
        <h1>Ledger Journal</h1>
        <Link to="/settings/general">Settings</Link>
      </>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([
      settings.addChildren(pages),
      dashboard,
      journal,
    ]),
    history: createMemoryHistory({ initialEntries: [entry] }),
    isServer: false,
  });
  await router.load();
  const localization = createLocalization();
  await localization.changeLanguage("en");
  const view = render(
    <LocalizationProvider localization={localization}>
      <RouterProvider router={router} />
    </LocalizationProvider>,
  );
  return { ...view, router, user: userEvent.setup() };
}

describe("SettingsLayout", () => {
  it.each([
    ["/settings/billing", 1],
    ["/Settings/Billing", 1],
    ["/settings/general", 0],
  ])(
    "on %s, tells the banner whether Billing reads the plan",
    async (at, n) => {
      await setup(at);
      await screen.findByRole("heading", { level: 1 });
      expect(screen.queryAllByText("reads what Billing reads")).toHaveLength(n);
    },
  );

  it("renders the layout, outlet and all settings tabs", async () => {
    const { container } = await setup();

    expect(container.querySelector("header")).toBeInTheDocument();
    expect(screen.getByRole("navigation")).toBeInTheDocument();
    expect(screen.getByRole("main")).toBeInTheDocument();
    expect(
      await screen.findByRole("heading", { name: "General settings" }),
    ).toBeVisible();
    for (const [path, label] of settingsPages) {
      expect(screen.getByRole("link", { name: label })).toHaveAttribute(
        "href",
        `/settings/${path}`,
      );
    }
    expect(screen.getByRole("link", { name: "General" })).toHaveAttribute(
      "aria-current",
      "page",
    );
    expect(screen.getByRole("link", { name: "SSH Keys" })).not.toHaveAttribute(
      "aria-current",
    );
  });

  // The router matches routes case-insensitively (#345, #347), so an
  // uppercase spelling lands on the same page and its tab is current.
  it("marks the current tab on an uppercase settings path", async () => {
    await setup("/SETTINGS/BILLING");

    const billing = screen.getByRole("link", { name: "Billing" });
    expect(billing).toHaveAttribute("aria-current", "page");
    expect(screen.getByRole("link", { name: "General" })).not.toHaveAttribute(
      "aria-current",
    );
    expect(revealed()).toEqual([billing]);
  });

  it("compiles a forced-colors underline for the current settings link", async () => {
    const { user } = await setup("/settings/billing");
    const nav = within(screen.getByRole("navigation"));
    const billing = nav.getByRole("link", { name: "Billing", current: "page" });
    const underline = billing.querySelector("span");
    expect(underline).toBeInTheDocument();
    const css = await compileAppCss([...underline!.classList]);
    expect(css).toMatch(
      /@media\s*\(forced-colors:\s*active\)\s*\{[^}]*background-color:\s*Highlight;/u,
    );
    expect(
      nav.getByRole("link", { name: "General" }).querySelector("span"),
    ).toBeNull();

    await user.click(nav.getByRole("link", { name: "SSH Keys" }));
    const keys = await nav.findByRole("link", {
      name: "SSH Keys",
      current: "page",
    });
    expect(keys.querySelector("span")?.className).toBe(underline!.className);
    expect(billing.querySelector("span")).toBeNull();
  });

  // At 320-390px the labels used to break mid-word ("Gen / eral") and SSH
  // Keys widened the whole page past the screen (w5/1235).
  it("keeps each tab on one line in a strip that scrolls, inside the screen", async () => {
    await setup("/settings/danger-zone");

    const tabs = settingsPages.map(([, label]) =>
      screen.getByRole("link", { name: label }),
    );
    for (const tab of tabs) {
      expect(tab).toHaveClass("shrink-0", "whitespace-nowrap");
      expect(tab.parentElement).toHaveClass("overflow-x-auto");
    }
    expect(screen.getByRole("main")).toHaveClass("min-w-0");

    const dangerZone = screen.getByRole("link", { name: "Danger Zone" });
    expect(revealed()).toEqual([dangerZone]);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({
      block: "nearest",
      inline: "nearest",
    });
  });

  it("brings a tab reached by Tab, and the next page's tab, into view", async () => {
    const { user } = await setup();
    const general = screen.getByRole("link", { name: "General" });
    expect(revealed()).toEqual([general]);

    screen.getByRole("link", { name: "Back" }).focus();
    await user.tab();
    await user.tab();
    const billing = screen.getByRole("link", { name: "Billing" });
    expect(billing).toHaveFocus();
    expect(revealed()).toEqual([general, general, billing]);

    await user.click(screen.getByRole("link", { name: "Danger Zone" }));
    await screen.findByRole("heading", { name: "Danger Zone settings" });
    expect(revealed().at(-1)).toBe(
      screen.getByRole("link", { name: "Danger Zone" }),
    );
  });

  it("hides Billing in the native app's web view", async () => {
    mockReactNative.isReactNative = true;
    await setup();
    expect(
      screen.queryByRole("link", { name: "Billing" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "General" })).toBeInTheDocument();
  });

  it.each(["/settings/api-keys", "/settings/billing?checkout=success"])(
    "opens the dashboard when %s was the first app page",
    async (entry) => {
      const { router, user } = await setup(entry);
      expect(router.history.canGoBack()).toBe(false);
      await user.click(screen.getByRole("link", { name: "SSH Keys" }));
      await screen.findByRole("heading", { name: "SSH Keys settings" });
      expect(router.history.canGoBack()).toBe(false);

      const back = screen.getByRole("link", { name: "Back" });
      expect(back).toHaveAttribute("href", "/ledger");
      await user.click(back);
      expect(
        await screen.findByRole("heading", { name: "Dashboard" }),
      ).toBeVisible();
      expect(router.state.location.href).toBe("/ledger");
    },
  );

  it("returns to the exact previous ledger URL after replacing tabs", async () => {
    const { router, user } = await setup(journalUrl);
    await user.click(screen.getByRole("link", { name: "Settings" }));
    await screen.findByRole("heading", { name: "General settings" });
    await user.click(screen.getByRole("link", { name: "SSH Keys" }));
    await screen.findByRole("heading", { name: "SSH Keys settings" });
    expect(router.history.canGoBack()).toBe(true);

    const back = screen.getByRole("link", { name: "Back" });
    expect(back).toHaveAttribute("href", "/ledger");
    back.focus();
    await user.keyboard("{Enter}");
    expect(
      await screen.findByRole("heading", { name: "Ledger Journal" }),
    ).toBeVisible();
    expect(router.state.location.href).toBe(journalUrl);
  });
});
