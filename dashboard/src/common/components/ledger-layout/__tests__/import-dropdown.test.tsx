import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { journalActionSearchSchema } from "@/common/lib/ledger-action-search";
import { Route as LedgerRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName";
import { ImportDropdown } from "../import-dropdown";

let canWrite = true;
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite }),
}));

const prefix = "/ledger/alice/my-ledger";
const source = `${prefix}/journal?time=2024&offset=60`;

async function createImportRouter() {
  const root = createRootRoute();
  const ledger = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: LedgerRoute.options.validateSearch,
    search: LedgerRoute.options.search,
    component: () => (
      <>
        <ImportDropdown />
        <Outlet />
      </>
    ),
  });
  const pages = ["/journal", "/import", "/receipt", "/link"].map((path) =>
    createRoute({
      getParentRoute: () => ledger,
      path,
      validateSearch:
        path === "/journal"
          ? (search: Record<string, unknown>) =>
              journalActionSearchSchema.parse(search)
          : undefined,
    }),
  );
  const router = createRouter({
    routeTree: root.addChildren([ledger.addChildren(pages)]),
    history: createMemoryHistory({ initialEntries: [source] }),
    isServer: false,
  });
  await router.load();
  return router;
}

async function setup() {
  const router = await createImportRouter();
  render(<RouterProvider router={router} />);
  return router;
}

describe("ImportDropdown", () => {
  beforeEach(() => {
    canWrite = true;
  });

  it("opens the Import menu on the first activation after hydration", async () => {
    const user = userEvent.setup();
    const router = await createImportRouter();
    const ui = <RouterProvider router={router} />;
    const container = document.createElement("div");
    container.innerHTML = renderToString(ui);
    const trigger = within(container).getByRole("button", { name: "Import" });
    expect(trigger).toBeDisabled();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    const onRecoverableError = vi.fn();
    document.body.appendChild(container);
    render(ui, { container, hydrate: true, onRecoverableError });
    expect(trigger).toBeEnabled();
    await user.click(trigger);
    expect(
      screen.getByRole("menuitem", { name: /^Smart Import/ }),
    ).toBeVisible();
    expect(onRecoverableError).not.toHaveBeenCalled();
  });

  it.each([
    [
      "Add an entry",
      "/journal",
      { time: 2024, offset: 60, action: "new-entry", directive: "transaction" },
    ],
    ["Smart Import", "/import", { time: 2024 }],
    ["Upload Receipt", "/receipt", { time: 2024 }],
    ["Connect Bank", "/link", { time: 2024 }],
  ])(
    "links %s without taking the current tab on a modified click",
    async (label, path, search) => {
      const router = await setup();
      const user = userEvent.setup();
      const trigger = screen.getByRole("button", { name: "Import" });
      const name = new RegExp(`^${label}`);
      for (const modifier of ["Meta", "Control"] as const) {
        await user.click(trigger);
        const link = await screen.findByRole("menuitem", { name });
        const href = link.getAttribute("href");
        expect(href).not.toBeNull();
        const url = new URL(href!, "https://example.invalid");
        expect(url.pathname).toBe(prefix + path);
        expect(Object.fromEntries(url.searchParams)).toEqual(
          Object.fromEntries(
            Object.entries(search).map(([key, value]) => [key, String(value)]),
          ),
        );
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
        expect(router.state.location.pathname).toBe(prefix + path);
        expect(router.state.location.search).toEqual(search);
        expect(screen.queryByRole("menu")).not.toBeInTheDocument();
      });
    },
  );

  it("does not offer a mutation action to read-only users", async () => {
    canWrite = false;
    await setup();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(screen.queryByText("Add an entry")).not.toBeInTheDocument();
    expect(screen.getByText("Smart Import")).toBeInTheDocument();
  });
});
