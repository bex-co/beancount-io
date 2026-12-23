import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  Outlet,
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  retainSearchParams,
} from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ledgerFilterSearchSchema } from "@/common/lib/ledger-search-params";
import { LedgerSearchParamsProvider } from "@/common/providers/ledger-search-params-provider";
import type { GetLedgerDocumentsQuery } from "@/graphql/definitions";
import LedgerDocumentsPage from "../index";

/**
 * Documents follows the header's Time, Account and filter scope as Events and
 * Statistics do: the read asks for the URL's scope, and an empty read under
 * that scope says only that nothing matched, not that the ledger records no
 * documents (w5/1278).
 */

type LedgerDocument = GetLedgerDocumentsQuery["getLedgerDocuments"][number];

const state = vi.hoisted(() => ({
  documents: [] as LedgerDocument[],
  variables: [] as Array<Record<string, unknown>>,
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: (
    _query: unknown,
    options: { variables: Record<string, unknown> },
  ) => {
    state.variables.push(options.variables);
    return {
      data: { getLedgerDocuments: state.documents },
      loading: false,
      error: undefined,
      refetch: vi.fn(),
    };
  },
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    i18n: { language: "en" },
    t: (key: string) => key,
  }),
}));

async function mountAt(initialEntry: string) {
  const rootRoute = createRootRoute({ component: () => <Outlet /> });
  // Mirrors the real parent route, which owns the shared ledger filters.
  const ledgerRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/ledger/$ledgerOwner/$ledgerName",
    validateSearch: (search) => ledgerFilterSearchSchema.parse(search),
    search: {
      middlewares: [retainSearchParams(["account", "filter", "time"])],
    },
    component: () => (
      <LedgerSearchParamsProvider>
        <Outlet />
      </LedgerSearchParamsProvider>
    ),
  });
  const documentsRoute = createRoute({
    getParentRoute: () => ledgerRoute,
    path: "/documents",
    component: LedgerDocumentsPage,
  });
  const destinations = ["/journal", "/events", "/files/tree/$branch"].map(
    (path) => createRoute({ getParentRoute: () => ledgerRoute, path }),
  );
  const router = createRouter({
    routeTree: rootRoute.addChildren([
      ledgerRoute.addChildren([documentsRoute, ...destinations]),
    ]),
    history: createMemoryHistory({ initialEntries: [initialEntry] }),
  });
  await router.load();
  render(<RouterProvider router={router} />);
  await waitFor(() => {
    expect(
      screen.getByRole("heading", { name: "page.documents.documents" }),
    ).toBeInTheDocument();
  });
  return router;
}

function lastVariables() {
  return state.variables.at(-1);
}

beforeEach(() => {
  state.documents = [];
  state.variables = [];
});

afterEach(() => {
  cleanup();
});

describe("Documents filter scope", () => {
  it("asks for the documents in the URL's time, account and filter", async () => {
    await mountAt(
      "/ledger/alice/books/documents?time=2026-08&account=Assets%3ABank&filter=%23trip",
    );

    expect(lastVariables()).toEqual({
      ledgerId: "alice/books",
      time: "2026-08",
      account: "Assets:Bank",
      filter: "#trip",
    });
  });

  it("follows the URL when the scope changes or is cleared", async () => {
    const router = await mountAt("/ledger/alice/books/documents?time=2026-08");
    expect(lastVariables()).toMatchObject({ time: "2026-08", account: "" });

    await act(async () => {
      router.history.push(
        "/ledger/alice/books/documents?account=Assets%3ABank",
      );
    });
    await waitFor(() =>
      expect(lastVariables()).toMatchObject({
        time: "",
        account: "Assets:Bank",
        filter: "",
      }),
    );

    await act(async () => {
      router.history.push("/ledger/alice/books/documents");
    });
    await waitFor(() =>
      expect(lastVariables()).toEqual({
        ledgerId: "alice/books",
        time: "",
        account: "",
        filter: "",
      }),
    );
  });

  it("keeps the scope on its Related Pages links", async () => {
    await mountAt("/ledger/alice/books/documents?time=2026-08");

    expect(
      screen.getByRole("link", { name: "common.relatedLinks.journal" }),
    ).toHaveAttribute("href", "/ledger/alice/books/journal?time=2026-08");
  });

  it("speaks for the ledger when nothing is filtered", async () => {
    await mountAt("/ledger/alice/books/documents");

    expect(
      screen.getByText("page.documents.noDocumentsFound"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("page.documents.noDocumentsMatchFilters"),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["time", "time=2010"],
    ["account", "account=Assets%3ABank"],
    ["filter", "filter=%23nothing"],
  ])("speaks only for the filters when %s is set", async (_field, search) => {
    await mountAt(`/ledger/alice/books/documents?${search}`);

    expect(
      screen.getByText("page.documents.noDocumentsMatchFilters"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("page.documents.noDocumentsMatchFiltersDescription"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("page.documents.noDocumentsFound"),
    ).not.toBeInTheDocument();
  });

  it("lists the matching documents under a filter", async () => {
    state.documents = [
      {
        __typename: "Document",
        filename: "statements/2026-08.pdf",
        account: "Assets:Cash",
        date: "2026-08-01",
        tags: [],
        links: [],
        meta: {},
      },
    ];
    await mountAt("/ledger/alice/books/documents?time=2026-08");

    expect(screen.getByText("statements/2026-08.pdf")).toBeInTheDocument();
    expect(
      screen.queryByText("page.documents.noDocumentsMatchFilters"),
    ).not.toBeInTheDocument();
  });
});
