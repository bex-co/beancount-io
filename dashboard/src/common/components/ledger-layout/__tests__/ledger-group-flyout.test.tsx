import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  act,
  render,
  screen,
  fireEvent,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FileSpreadsheet } from "lucide-react";
import { LedgerSidebarGroup } from "../ledger-sidebar-group";
import { SidebarProvider } from "@/common/components/ui/sidebar";
import { matchesViewport } from "@/test/viewport-media";

// Stub the router Link as a plain anchor so the flyout can render without a
// RouterProvider; we only care about the flyout's open/select behavior here.
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    to,
    children,
    onClick,
    ...rest
  }: {
    to: string;
    children: React.ReactNode;
    onClick?: () => void;
  } & React.ComponentProps<"a">) => (
    <a
      {...rest}
      href={to}
      onClick={(event) => {
        event.preventDefault();
        onClick?.();
      }}
    >
      {children}
    </a>
  ),
}));

const items = [
  { id: "income", label: "Income statement", path: "/x/income" },
  { id: "balance", label: "Balance sheet", path: "/x/balance" },
];

function renderFlyout(
  props?: Partial<Parameters<typeof LedgerSidebarGroup>[0]>,
) {
  return render(
    <SidebarProvider>
      <input aria-label="Search accounts" />
      <LedgerSidebarGroup
        label="Reports"
        icon={FileSpreadsheet}
        items={items}
        currentPath="/x/income"
        isActive={false}
        onNavigate={vi.fn()}
        inRail
        inlineOpen={false}
        onInlineToggle={vi.fn()}
        {...props}
      />
    </SidebarProvider>,
  );
}

describe("LedgerSidebarGroup", () => {
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: (query: string): MediaQueryList => ({
        matches: matchesViewport(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
    });
  });

  afterEach(() => {
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  it("hides the group's destinations until the icon is activated", () => {
    renderFlyout();
    // The trigger (group label) is present, but its items are not yet shown —
    // i.e. the icon is not a dead click; it gates a flyout.
    expect(screen.getByRole("button", { name: "Reports" })).toBeInTheDocument();
    expect(screen.queryByText("Income statement")).not.toBeInTheDocument();
  });

  it("opens the flyout of destinations when the icon is clicked", async () => {
    renderFlyout();
    fireEvent.click(screen.getByRole("button", { name: "Reports" }));
    expect(await screen.findByText("Income statement")).toBeInTheDocument();
    expect(screen.getByText("Balance sheet")).toBeInTheDocument();
  });

  // The router matches routes case-insensitively (#347), so the flyout's
  // current destination is marked in any case too.
  it("marks the current destination in any case", async () => {
    renderFlyout({ currentPath: "/X/INCOME" });
    fireEvent.click(screen.getByRole("button", { name: "Reports" }));
    expect(
      (await screen.findByText("Income statement")).closest("[data-active]"),
    ).toHaveAttribute("data-active", "true");
    expect(
      screen.getByText("Balance sheet").closest("[data-active]"),
    ).toHaveAttribute("data-active", "false");
  });

  it.each([
    ["Reports", "keyboard"],
    ["Berichte", "keyboard"],
    ["Erweitert", "mouse hover"],
  ])(
    "names the %s flyout dialog by its group, opened by %s (w4/1012)",
    async (label, via) => {
      const user = userEvent.setup();
      renderFlyout({ label });
      const trigger = screen.getByRole("button", { name: label });
      if (via === "keyboard") {
        trigger.focus();
        await user.keyboard("{Enter}");
      } else {
        await user.hover(trigger);
      }

      const dialog = await screen.findByRole("dialog", { name: label });
      expect(dialog).toContainElement(
        screen.getByRole("link", { name: "Income statement" }),
      );
      // Escape still closes it, handing focus back to the icon that had it.
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      if (via === "keyboard") expect(trigger).toHaveFocus();
    },
  );

  it("opens the flyout when a mouse hovers the icon", async () => {
    const { container } = renderFlyout();
    const item = container.querySelector(
      '[data-slot="sidebar-menu-item"]',
    ) as HTMLElement;
    fireEvent.pointerEnter(item, { pointerType: "mouse" });
    expect(await screen.findByText("Income statement")).toBeInTheDocument();
  });

  it.each([
    { label: "Reports", role: "link", landingPath: "/x/income" },
    { label: "Import", role: "button" },
    { label: "Advanced", role: "button" },
  ] as const)(
    "preserves typing while the mouse crosses $label",
    async (group) => {
      const user = userEvent.setup();
      renderFlyout(group);
      const field = screen.getByRole("textbox", { name: "Search accounts" });
      await user.type(field, "Che");
      const trigger = screen.getByRole(group.role, { name: group.label });
      await user.hover(trigger);
      expect(
        await screen.findByRole("dialog", { name: group.label }),
      ).toBeVisible();
      expect(field).toHaveFocus();
      await user.unhover(trigger);
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
      expect(field).toHaveFocus();
      await user.keyboard("ck");
      expect(field).toHaveValue("Check");
    },
  );

  it("calls onNavigate when a destination is chosen", async () => {
    const onNavigate = vi.fn();
    renderFlyout({ onNavigate });
    fireEvent.click(screen.getByRole("button", { name: "Reports" }));
    fireEvent.click(await screen.findByText("Balance sheet"));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  /**
   * A tap emits pointerenter, then the trigger's click, then pointerleave. When
   * the hover handlers answered touch as well, the enter opened the flyout, the
   * click toggled it shut and the leave scheduled a close on top — one tap could
   * never leave it open. These cases play the real event order rather than
   * calling a click handler in isolation.
   */
  it("leaves the flyout open after a tap", async () => {
    const { container } = renderFlyout();
    const item = container.querySelector(
      '[data-slot="sidebar-menu-item"]',
    ) as HTMLElement;
    const trigger = screen.getByRole("button", { name: "Reports" });

    fireEvent.pointerEnter(item, { pointerType: "touch" });
    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.pointerUp(trigger, { pointerType: "touch" });
    fireEvent.click(trigger);
    fireEvent.pointerLeave(item, { pointerType: "touch" });

    expect(await screen.findByText("Income statement")).toBeInTheDocument();

    // And it survives past the hover close delay.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(screen.getByText("Income statement")).toBeInTheDocument();
  });

  it("navigates from a tapped flyout", async () => {
    const onNavigate = vi.fn();
    const { container } = renderFlyout({ onNavigate });
    const item = container.querySelector(
      '[data-slot="sidebar-menu-item"]',
    ) as HTMLElement;
    const trigger = screen.getByRole("button", { name: "Reports" });

    fireEvent.pointerEnter(item, { pointerType: "touch" });
    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.pointerUp(trigger, { pointerType: "touch" });
    fireEvent.click(trigger);
    fireEvent.pointerLeave(item, { pointerType: "touch" });

    fireEvent.click(await screen.findByText("Balance sheet"));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  it("still closes on mouse leave after the delay", async () => {
    const { container } = renderFlyout();
    const item = container.querySelector(
      '[data-slot="sidebar-menu-item"]',
    ) as HTMLElement;

    fireEvent.pointerEnter(item, { pointerType: "mouse" });
    expect(await screen.findByText("Income statement")).toBeInTheDocument();

    fireEvent.pointerLeave(item, { pointerType: "mouse" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(screen.queryByText("Income statement")).not.toBeInTheDocument();
  });

  it("does not close a tapped flyout when a touch pointer leaves", async () => {
    const { container } = renderFlyout();
    const item = container.querySelector(
      '[data-slot="sidebar-menu-item"]',
    ) as HTMLElement;
    fireEvent.click(screen.getByRole("button", { name: "Reports" }));
    expect(await screen.findByText("Income statement")).toBeInTheDocument();

    fireEvent.pointerLeave(item, { pointerType: "touch" });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(screen.getByText("Income statement")).toBeInTheDocument();
  });

  describe("with a landing page", () => {
    it("goes to the group's first page when the icon is clicked", () => {
      const onNavigate = vi.fn();
      renderFlyout({ landingPath: "/x/income", onNavigate });
      const icon = screen.getByRole("link", { name: "Reports" });
      expect(icon).toHaveAttribute("href", "/x/income");
      fireEvent.click(icon);
      expect(onNavigate).toHaveBeenCalledTimes(1);
      expect(screen.queryByText("Balance sheet")).not.toBeInTheDocument();
    });

    it("still lists the destinations on mouse hover", async () => {
      const { container } = renderFlyout({ landingPath: "/x/income" });
      const item = container.querySelector(
        '[data-slot="sidebar-menu-item"]',
      ) as HTMLElement;
      fireEvent.pointerEnter(item, { pointerType: "mouse" });
      expect(await screen.findByText("Balance sheet")).toBeInTheDocument();
    });

    it("opens the destinations from the keyboard with an arrow", async () => {
      renderFlyout({ landingPath: "/x/income" });
      const icon = screen.getByRole("link", { name: "Reports" });
      fireEvent.keyDown(icon, { key: "ArrowRight" });
      expect(await screen.findByText("Balance sheet")).toBeInTheDocument();
      expect(icon).toHaveAttribute("aria-expanded", "true");
    });

    it("returns focus after Escape to the link that opened the flyout", async () => {
      const user = userEvent.setup();
      renderFlyout({ landingPath: "/x/income" });
      const link = screen.getByRole("link", { name: "Reports" });
      link.focus();
      await user.keyboard("{ArrowRight}");
      const dialog = await screen.findByRole("dialog", { name: "Reports" });
      await user.tab();
      expect(dialog).toContainElement(document.activeElement as HTMLElement);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(link).toHaveFocus());
      expect(dialog).not.toBeInTheDocument();
    });

    it("leaves focus on the outside control clicked to dismiss it", async () => {
      const user = userEvent.setup();
      renderFlyout({ landingPath: "/x/income" });
      screen.getByRole("link", { name: "Reports" }).focus();
      await user.keyboard("{ArrowDown}");
      const dialog = await screen.findByRole("dialog", { name: "Reports" });
      const field = screen.getByRole("textbox", { name: "Search accounts" });
      await user.click(field);
      await waitFor(() => expect(dialog).not.toBeInTheDocument());
      expect(field).toHaveFocus();
    });
  });
});
