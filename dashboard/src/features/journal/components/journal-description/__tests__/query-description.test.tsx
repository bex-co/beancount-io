import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { getClickableRowProps } from "@/common/components/clickable-row";
import { DirectiveType, type JournalQuery } from "@/common/types/journal";
import { JournalDescription } from "..";

// w31-routine/145: the ledger lists a stored query as a `Query` with its name and
// BQL. It used to arrive as a `Custom`, so the Journal must keep showing both.
const stored: JournalQuery = {
  directive_type: DirectiveType.QUERY,
  entry_hash: "synthetic-query",
  date: "2026-01-05",
  name: "qa-q",
  query_string: "SELECT account WHERE account ~ 'Cash'",
};

describe("JournalDescription of a stored query", () => {
  it("shows the query's name and its BQL", () => {
    render(<JournalDescription directive={stored} />);
    expect(screen.getByText("qa-q")).toBeInTheDocument();
    expect(
      screen.getByText("SELECT account WHERE account ~ 'Cash'"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/unknownDirectiveType|Unknown/)).toBeNull();
  });

  it("keeps both on one line in the compact layout", () => {
    const { container } = render(
      <JournalDescription directive={stored} compact />,
    );
    expect(container.textContent).toBe(
      "qa-q · SELECT account WHERE account ~ 'Cash'",
    );
  });

  it.each([false, true])(
    "runs the stored query from the row (compact=%s)",
    async (compact) => {
      const directive = { ...stored, name: String.raw`cash "on hand" \ USD` };
      const openEntryContext = vi.fn();
      const rootRoute = createRootRoute();
      const journal = createRoute({
        getParentRoute: () => rootRoute,
        path: "/ledger/$ledgerOwner/$ledgerName/journal",
        component: () => (
          <table>
            <tbody>
              <tr
                {...getClickableRowProps(openEntryContext, {
                  preserveTableSemantics: true,
                })}
              >
                <td>
                  <JournalDescription
                    directive={directive}
                    ledgerOwner="owner"
                    ledgerName="books"
                    compact={compact}
                  />
                </td>
              </tr>
            </tbody>
          </table>
        ),
      });
      const query = createRoute({
        getParentRoute: () => rootRoute,
        path: "/ledger/$ledgerOwner/$ledgerName/query",
        component: () => <h1>Query</h1>,
      });
      const router = createRouter({
        routeTree: rootRoute.addChildren([journal, query]),
        history: createMemoryHistory({
          initialEntries: ["/ledger/owner/books/journal"],
        }),
      });
      await router.load();
      render(<RouterProvider router={router} />);

      const link = screen.getByRole("link", { name: directive.name });
      const href = new URL(
        link.getAttribute("href") ?? "",
        "https://example.test",
      );
      expect(href.pathname).toBe("/ledger/owner/books/query");
      expect(href.searchParams.get("query")).toBe(
        String.raw`run "cash \"on hand\" \\ USD"`,
      );
      expect(screen.getByText(stored.query_string!)).toBeInTheDocument();

      await userEvent.click(link);
      expect(
        await screen.findByRole("heading", { name: "Query" }),
      ).toBeInTheDocument();
      expect(openEntryContext).not.toHaveBeenCalled();
    },
  );
});
