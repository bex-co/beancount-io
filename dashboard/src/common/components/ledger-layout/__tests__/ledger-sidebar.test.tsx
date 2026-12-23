import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render as renderComponent,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import { format } from "date-fns";
import { SidebarProvider } from "@/common/components/ui/sidebar";
import i18n from "@/i18n";
import { LedgerSidebar } from "../ledger-sidebar";

const mocks = vi.hoisted(() => ({
  errorsDocument: {},
  eventsDocument: {},
  errors: [] as Array<{ message: string }>,
  events: [] as Array<{ date: string }>,
  upcomingEventsDays: 7,
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    to,
    children,
    activeOptions: _activeOptions,
    ...props
  }: React.ComponentProps<"a"> & { to: string; activeOptions?: unknown }) => (
    <a href={to} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: (document: object) =>
    document === mocks.errorsDocument
      ? { data: { getLedgerErrors: mocks.errors } }
      : { data: { getLedgerEvents: mocks.events } },
}));

vi.mock("@/graphql/definitions.ts", () => ({
  GetLedgerErrorsDocument: mocks.errorsDocument,
  GetLedgerEventsDocument: mocks.eventsDocument,
}));

vi.mock("@/common/hooks/use-cookie-storage-state/cookie", () => ({
  getCookie: () => undefined,
  setCookie: () => {},
  removeCookie: () => {},
}));

function render(sidebar: React.ReactElement, width = 1440) {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  return renderComponent(sidebar, { wrapper: SidebarProvider });
}

const originalWidth = window.innerWidth;
afterEach(() => {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: originalWidth,
  });
});

vi.mock("@/common/lib/utils/encode.ts", () => ({
  decodeLedgerId: () => ({ ledgerOwner: "alice", ledgerName: "book" }),
}));

vi.mock("@/common/lib/fava-options", () => ({
  getUpcomingEventsDays: () => mocks.upcomingEventsDays,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: {} }),
}));

vi.mock("../ledger-switcher", () => ({
  LedgerSwitcher: () => <div>Ledger switcher</div>,
}));

vi.mock("../../authenticated", () => ({
  Authenticated: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("../go-to-account.tsx", () => ({
  AccountCombobox: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock("../add-directive-button.tsx", () => ({
  AddDirectiveButton: () => <button type="button">Add directive</button>,
}));

vi.mock("../directive-usage-indicator.tsx", () => ({
  DirectiveUsageIndicator: () => null,
}));

vi.mock("@/common/components/ledger-permission/write", () => ({
  LedgerWritePermission: ({ children }: { children: React.ReactNode }) =>
    children,
}));

describe("LedgerSidebar", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.errors = [];
    mocks.events = [];
    mocks.upcomingEventsDays = 7;
  });

  it("takes the first group and sidebar toggle actions after hydration", async () => {
    const user = userEvent.setup();
    window.innerWidth = 1440;
    const ui = (
      <SidebarProvider>
        <LedgerSidebar ledgerId="alice/book" currentPath="/ledger/alice/book" />
      </SidebarProvider>
    );
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const view = within(container);
    const reports = view.getByRole("button", { name: "Reports", exact: true });
    const imports = view.getByRole("button", { name: "Import", exact: true });
    const advanced = view.getByRole("button", {
      name: "Advanced",
      exact: true,
    });
    const collapse = view.getByRole("button", { name: "Collapse sidebar" });
    const controls = [reports, imports, advanced, collapse];
    for (const control of controls) expect.soft(control).toBeDisabled();
    expect(reports).toHaveAttribute("aria-expanded", "false");
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    expect(
      view.getByRole("link", { name: "Reports", exact: true }),
    ).toHaveAttribute("href", "/ledger/alice/book/income-statement");

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    renderComponent(ui, { container, hydrate: true, onRecoverableError });
    for (const control of controls) expect(control).toBeEnabled();
    for (const group of [reports, imports, advanced]) {
      await user.click(group);
      expect(group).toHaveAttribute("aria-expanded", "true");
    }
    await user.click(collapse);
    expect(collapse).toHaveAttribute("aria-expanded", "false");
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it("shows core workflows and keeps specialist destinations collapsed", async () => {
    const user = userEvent.setup();
    render(
      <LedgerSidebar ledgerId="alice/book" currentPath="/ledger/alice/book" />,
    );

    for (const label of [
      "Overview",
      "Journal",
      "Accounts",
      "Budget",
      "Files",
      "Ask Beancount.io",
      "Ledger Settings",
    ]) {
      expect(screen.getByRole("link", { name: label })).toBeInTheDocument();
    }

    // Group headers toggle disclosure; every group keeps a button for that.
    for (const label of ["Reports", "Import", "Advanced"]) {
      expect(screen.getByRole("button", { name: label })).toBeInTheDocument();
    }
    // Only Reports has an obvious first read, so only its label navigates.
    expect(screen.getByRole("link", { name: "Reports" })).toHaveAttribute(
      "href",
      "/ledger/alice/book/income-statement",
    );
    for (const label of ["Import", "Advanced"]) {
      expect(screen.queryByRole("link", { name: label })).toBeNull();
    }

    expect(screen.queryByText("Income Statement")).not.toBeInTheDocument();
    expect(screen.queryByText("Query")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Status" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("Need Help?")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Reports" }));

    expect(screen.getByText("Income Statement")).toBeInTheDocument();
    expect(screen.getByText("Balance Sheet")).toBeInTheDocument();
    expect(screen.getByText("Trial Balance")).toBeInTheDocument();
    expect(screen.getByText("Holdings")).toBeInTheDocument();
    expect(screen.getByText("Statistics")).toBeInTheDocument();

    expect(screen.getByRole("link", { name: "Balance Sheet" })).toHaveAttribute(
      "href",
      "/ledger/alice/book/balance-sheet",
    );
    expect(screen.getByRole("link", { name: "Overview" })).toHaveAttribute(
      "href",
      "/ledger/alice/book",
    );
  });

  it("automatically reveals the group containing the active route", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/ledger/alice/book/commodities"
      />,
    );

    expect(screen.getByRole("button", { name: "Advanced" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      screen.getByRole("link", { name: "Commodities" }),
    ).toBeInTheDocument();
  });

  it("promotes an active status destination when it is the only visible item", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/ledger/alice/book/events"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Status" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Events" })).toBeInTheDocument();
  });

  it("keeps Errors at the top level when it is the only visible status item", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/ledger/alice/book/errors"
      />,
    );

    expect(
      screen.queryByRole("button", { name: "Status" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Errors" })).toBeInTheDocument();
  });

  // The router matches routes case-insensitively (#347), so an uppercase
  // spelling is on the same page: its item is active and its group open.
  it("marks the Journal item active on an uppercase journal URL", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/LEDGER/alice/book/JOURNAL"
      />,
    );

    expect(
      screen.getByRole("link", { name: "Journal" }).closest("[data-active]"),
    ).toHaveAttribute("data-active", "true");
  });

  it("keeps the Files item active on an uppercase file URL", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/Ledger/alice/book/FILES/blob/main/journal.bean"
      />,
    );

    expect(
      screen.getByRole("link", { name: "Files" }).closest("[data-active]"),
    ).toHaveAttribute("data-active", "true");
  });

  it("reveals the group containing an uppercase route", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/LEDGER/alice/book/COMMODITIES"
      />,
    );

    expect(screen.getByRole("button", { name: "Advanced" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );
    expect(
      screen
        .getByRole("link", { name: "Commodities" })
        .closest("[data-active]"),
    ).toHaveAttribute("data-active", "true");
  });

  it("promotes an uppercase status destination when it is the only visible item", () => {
    render(
      <LedgerSidebar
        ledgerId="alice/book"
        currentPath="/LEDGER/alice/book/EVENTS"
      />,
    );

    expect(screen.getByRole("link", { name: "Events" })).toBeInTheDocument();
  });

  it("shows status only when the ledger needs attention", async () => {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    mocks.errors = [{ message: "one" }, { message: "two" }];
    mocks.events = [{ date: today.toISOString().slice(0, 10) }];
    const user = userEvent.setup();

    render(
      <LedgerSidebar ledgerId="alice/book" currentPath="/ledger/alice/book" />,
    );

    const statusButton = screen.getByRole("button", { name: /Status/ });
    expect(statusButton).toHaveTextContent("3");

    await user.click(statusButton);
    expect(screen.getByRole("link", { name: "Errors" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Events" })).toBeInTheDocument();
  });

  it.each([
    ["en", "1,044", "1", "1,045"],
    ["fa", "۱٬۰۴۴", "۱", "۱٬۰۴۵"],
  ])(
    "formats Errors, Events and the total in %s",
    async (language, errors, events, total) => {
      mocks.errors = Array.from({ length: 1044 }, (_, index) => ({
        message: `Error ${index}`,
      }));
      mocks.events = [{ date: format(new Date(), "yyyy-MM-dd") }];
      await i18n.changeLanguage(language);
      try {
        render(
          <LedgerSidebar
            ledgerId="alice/book"
            currentPath="/ledger/alice/book/errors"
          />,
        );

        expect(
          screen.getByRole("button", { name: /Status/ }),
        ).toHaveTextContent(total);
        expect(
          screen.getByRole("link", { name: "Errors" }).closest("li"),
        ).toHaveTextContent(errors);
        expect(
          screen.getByRole("link", { name: "Events" }).closest("li"),
        ).toHaveTextContent(new RegExp(`Events${events}$`));
      } finally {
        await i18n.changeLanguage("en");
      }
    },
  );

  /**
   * Fava's help says to set `upcoming-events` to 0 to turn the reminder off,
   * but an inclusive window still counted an event on its own day (w5/1228).
   */
  describe("with upcoming-events set to 0", () => {
    beforeEach(() => {
      mocks.upcomingEventsDays = 0;
      mocks.events = [{ date: format(new Date(), "yyyy-MM-dd") }];
    });

    it("hides Events on the event's own day", () => {
      render(
        <LedgerSidebar
          ledgerId="alice/book"
          currentPath="/ledger/alice/book"
        />,
      );

      expect(
        screen.queryByRole("link", { name: /Events/ }),
      ).not.toBeInTheDocument();
    });

    it("leaves the event out of the Status badge and the Events row", () => {
      mocks.errors = [{ message: "one" }, { message: "two" }];

      // The Events page keeps its own link, which opens the Status group.
      render(
        <LedgerSidebar
          ledgerId="alice/book"
          currentPath="/ledger/alice/book/events"
        />,
      );

      expect(screen.getByRole("button", { name: /Status/ })).toHaveTextContent(
        "2",
      );
      const eventsRow = screen
        .getByRole("link", { name: "Events" })
        .closest("li");
      expect(eventsRow).toHaveTextContent(/^Events$/);
    });
  });

  it("exposes a labelled Ledger navigation landmark", () => {
    render(
      <LedgerSidebar ledgerId="alice/book" currentPath="/ledger/alice/book" />,
    );

    expect(
      screen.getByRole("navigation", { name: "Ledger" }),
    ).toBeInTheDocument();
  });

  /**
   * The current page's group opens on arrival, but its disclosure used to be
   * stuck open: activation flipped nothing because the active route forced
   * it true (w4/300).
   */
  describe("closing the group of the current page", () => {
    const balanceSheet = "/ledger/alice/book/balance-sheet";

    it("closes and reopens the active Reports group from its chevron", async () => {
      const user = userEvent.setup();
      render(
        <LedgerSidebar ledgerId="alice/book" currentPath={balanceSheet} />,
      );
      const chevron = screen.getByRole("button", { name: "Reports" });
      expect(chevron).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("link", { name: "Balance Sheet" })).toBeVisible();

      chevron.focus();
      await user.keyboard("{Enter}");
      expect(chevron).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("link", { name: "Balance Sheet" })).toBeNull();
      expect(document.activeElement).toBe(chevron);

      await user.keyboard(" ");
      expect(chevron).toHaveAttribute("aria-expanded", "true");
      expect(screen.getByRole("link", { name: "Balance Sheet" })).toBeVisible();

      await user.click(chevron);
      expect(chevron).toHaveAttribute("aria-expanded", "false");
      // The landing link beside it still navigates.
      expect(screen.getByRole("link", { name: "Reports" })).toHaveAttribute(
        "href",
        "/ledger/alice/book/income-statement",
      );
    });

    it("closes an active group whose header is its own button", async () => {
      const user = userEvent.setup();
      render(
        <LedgerSidebar
          ledgerId="alice/book"
          currentPath="/ledger/alice/book/commodities"
        />,
      );
      const advanced = screen.getByRole("button", { name: "Advanced" });
      await user.click(advanced);
      expect(advanced).toHaveAttribute("aria-expanded", "false");
      expect(screen.queryByRole("link", { name: "Commodities" })).toBeNull();
      // An inactive group still opens and closes.
      const reports = screen.getByRole("button", { name: "Reports" });
      await user.click(reports);
      expect(reports).toHaveAttribute("aria-expanded", "true");
      await user.click(reports);
      expect(reports).toHaveAttribute("aria-expanded", "false");
    });

    it("reveals the group again when the reader arrives on another of its pages", async () => {
      const user = userEvent.setup();
      const { rerender } = render(
        <LedgerSidebar ledgerId="alice/book" currentPath={balanceSheet} />,
      );
      await user.click(screen.getByRole("button", { name: "Reports" }));
      expect(screen.queryByRole("link", { name: "Balance Sheet" })).toBeNull();

      rerender(
        <LedgerSidebar
          ledgerId="alice/book"
          currentPath="/ledger/alice/book/trial-balance"
        />,
      );
      expect(screen.getByRole("button", { name: "Reports" })).toHaveAttribute(
        "aria-expanded",
        "true",
      );
      expect(screen.getByRole("link", { name: "Trial Balance" })).toBeVisible();
    });
  });
});

describe("LedgerSidebar's own collapse control", () => {
  const sidebar = (
    <LedgerSidebar ledgerId="alice/book" currentPath="/ledger/alice/book" />
  );

  it("keeps the desktop control focused through collapse and expansion", async () => {
    const user = userEvent.setup();
    render(sidebar);
    const toggle = screen.getByRole("button", { name: "Collapse sidebar" });
    toggle.focus();

    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Expand sidebar" })).toBe(toggle);
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(document.getElementById(toggle.getAttribute("aria-controls")!)).toBe(
      screen.getByRole("navigation", { name: "Ledger" }),
    );

    await user.keyboard("{Enter}");
    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBe(
      toggle,
    );
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "true");
  });

  it.each([
    ["link", "Journal"],
    ["link", "Reports"],
    ["button", "Advanced"],
  ] as const)(
    "keeps the %s %s focused when Ctrl+B collapses and expands",
    async (role, name) => {
      const user = userEvent.setup();
      render(sidebar);
      const item = screen.getByRole(role, { name });
      item.focus();

      await user.keyboard("{Control>}b{/Control}");
      expect(
        screen.getByRole("button", { name: "Expand sidebar" }),
      ).toBeInTheDocument();
      expect(item).toHaveFocus();

      await user.keyboard("{Control>}b{/Control}");
      expect(
        screen.getByRole("button", { name: "Collapse sidebar" }),
      ).toBeInTheDocument();
      expect(item).toHaveFocus();
    },
  );

  it("takes the tablet reader to the links and restores focus when the overlay closes", async () => {
    const user = userEvent.setup();
    render(sidebar, 1024);
    const toggle = screen.getByRole("button", { name: "Expand sidebar" });
    act(() => toggle.focus());
    await user.keyboard("{Enter}");

    expect(screen.getByRole("button", { name: "Collapse sidebar" })).toBe(
      toggle,
    );
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("link", { name: "Overview" })).toHaveFocus();
    await user.tab();
    expect(screen.getByRole("link", { name: "Journal" })).toHaveFocus();
    await user.keyboard("{Escape}");
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    const backdrop = document.querySelector<HTMLElement>(
      '[data-slot="sidebar"] > [aria-hidden="true"]',
    )!;
    fireEvent.click(backdrop);
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    await user.keyboard("{Enter}");
    await user.click(toggle);
    expect(toggle).toHaveFocus();
    expect(toggle).toHaveAttribute("aria-expanded", "false");
  });

  it("leaves a phone's drawer to the header's control", () => {
    render(sidebar, 390);
    expect(
      screen.queryByRole("button", { name: /sidebar/i }),
    ).not.toBeInTheDocument();
  });
});
