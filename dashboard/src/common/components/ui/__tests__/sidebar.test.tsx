import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import {
  SidebarMenuAction,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarGroupAction,
  SidebarProvider,
  useSidebar,
} from "../sidebar";
import { matchesViewport } from "@/test/viewport-media";
import { compileAppCss, parseRules } from "@/test/tailwind";

// Test component that uses the useSidebar hook
function TestComponent() {
  const { isMobile, openMobile, setOpenMobile } = useSidebar();

  return (
    <div>
      <div data-testid="is-mobile">{isMobile ? "mobile" : "desktop"}</div>
      <div data-testid="open-mobile">{openMobile ? "open" : "closed"}</div>
      <button data-testid="set-open" onClick={() => setOpenMobile(true)}>
        Open
      </button>
      <button data-testid="set-closed" onClick={() => setOpenMobile(false)}>
        Close
      </button>
    </div>
  );
}

describe("Sidebar", () => {
  let originalMatchMedia: typeof window.matchMedia;

  beforeEach(() => {
    // Save original matchMedia
    originalMatchMedia = window.matchMedia;

    // Mock window.matchMedia
    const mockMatchMedia = (query: string) => {
      const matches = matchesViewport(query);
      const mql: MediaQueryList = {
        matches,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      };
      return mql;
    };

    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: mockMatchMedia,
    });
  });

  afterEach(() => {
    // Restore original matchMedia
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: originalMatchMedia,
    });
  });

  describe("useSidebar hook", () => {
    it("should provide sidebar context values", () => {
      render(
        <SidebarProvider>
          <TestComponent />
        </SidebarProvider>,
      );

      // Check that context values are available
      expect(screen.getByTestId("is-mobile")).toBeInTheDocument();
      expect(screen.getByTestId("open-mobile")).toBeInTheDocument();
    });

    it("should allow setting openMobile state", () => {
      render(
        <SidebarProvider>
          <TestComponent />
        </SidebarProvider>,
      );

      // Initially should be closed
      expect(screen.getByTestId("open-mobile")).toHaveTextContent("closed");

      // Click open button
      fireEvent.click(screen.getByTestId("set-open"));
      expect(screen.getByTestId("open-mobile")).toHaveTextContent("open");

      // Click close button
      fireEvent.click(screen.getByTestId("set-closed"));
      expect(screen.getByTestId("open-mobile")).toHaveTextContent("closed");
    });

    it("should throw error when used outside SidebarProvider", () => {
      // Suppress console.error for this test
      const consoleError = vi
        .spyOn(console, "error")
        .mockImplementation(() => {});

      expect(() => {
        render(<TestComponent />);
      }).toThrow("useSidebar must be used within a SidebarProvider.");

      consoleError.mockRestore();
    });
  });

  describe("SidebarMenuSubButton", () => {
    it("fills the nested navigation row", () => {
      render(
        <SidebarMenuSubButton asChild>
          <button type="button">Nested destination</button>
        </SidebarMenuSubButton>,
      );

      expect(
        screen.getByRole("button", { name: "Nested destination" }),
      ).toHaveClass("w-full");
    });
  });
});

describe("SidebarMenuAction target size (w0/015)", () => {
  it("renders a 24px (size-6) target rather than the old 20px (w-5) one", () => {
    // jsdom has no layout, so the Tailwind size utility is the contract here;
    // axe-core's target-size rule failed every ledger route on the old w-5.
    render(<SidebarMenuAction aria-label="Add new journal entry" />);
    const action = screen.getByRole("button", {
      name: "Add new journal entry",
    });
    expect(action).toHaveClass("size-6");
    expect(action).not.toHaveClass("w-5");
  });
});

it("marks the current top-level and nested sidebar destinations in forced colors", () => {
  render(
    <SidebarProvider>
      <SidebarMenuButton asChild isActive>
        <a href="/journal" aria-current="page">
          Journal
        </a>
      </SidebarMenuButton>
      <SidebarMenuSubButton isActive href="/balance-sheet" aria-current="page">
        Balance Sheet
      </SidebarMenuSubButton>
      <SidebarMenuSubButton href="/income-statement">
        Income Statement
      </SidebarMenuSubButton>
    </SidebarProvider>,
  );

  for (const name of ["Journal", "Balance Sheet"]) {
    const current = screen.getByRole("link", { name, current: "page" });
    expect(current).toHaveAttribute("data-active", "true");
    expect(current).toHaveClass("data-[active=true]:forced-selected");
  }
  expect(
    screen.getByRole("link", { name: "Income Statement" }),
  ).toHaveAttribute("data-active", "false");
});

it("places sidebar controls, reserved padding and submenu guides on logical sides (w5/1545)", async () => {
  const { container } = render(
    <SidebarProvider>
      <SidebarMenuButton>Errors</SidebarMenuButton>
      <SidebarMenuAction aria-label="Search accounts" />
      <SidebarMenuBadge>2</SidebarMenuBadge>
      <SidebarMenuSub />
      <SidebarGroupAction aria-label="Reports" />
    </SidebarProvider>,
  );
  const slots = [
    "menu-button",
    "menu-action",
    "menu-badge",
    "menu-sub",
    "group-action",
  ];
  const nodes = slots.map(
    (slot) => container.querySelector(`[data-slot="sidebar-${slot}"]`)!,
  );
  const rules = parseRules(
    await compileAppCss(nodes.flatMap((node) => [...node.classList])),
  );
  const [button, action, badge, submenu, groupAction] = nodes.map((node) =>
    [...node.classList].map((name) => rules.get(name) ?? "").join("\n"),
  );

  expect(action).toMatch(/inset-inline-end:\s*calc\(var\(--spacing\) \* 1\)/);
  expect(badge).toMatch(/inset-inline-end:\s*calc\(var\(--spacing\) \* 1\)/);
  expect(groupAction).toMatch(
    /inset-inline-end:\s*calc\(var\(--spacing\) \* 3\)/,
  );
  expect(button).toMatch(/text-align:\s*start/);
  for (const control of ["menu-action", "menu-badge"]) {
    expect(
      rules.get(`group-has-data-[sidebar=${control}]/menu-item:pe-8`),
    ).toMatch(/padding-inline-end:\s*calc\(var\(--spacing\) \* 8\)/);
  }
  expect(submenu).toMatch(/border-inline-start-width:\s*1px/);
  expect(rules.get("rtl:-translate-x-px")).toMatch(/--tw-translate-x:\s*-1px/);
});
