import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { cleanup, render, screen, within } from "@testing-library/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import { Route as BlobRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.files.blob.$branch.$";
import { Route as TreeRoute } from "@/routes/ledger.$ledgerOwner.$ledgerName.files.tree.$branch.$";
import {
  FileErrorView,
  FileLoadingView,
} from "../../file-editor/components/ledger-file-view/file-loading-error-views";
import { responseStatus } from "@/test/response-status";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

const ledger = "/ledger/open_ledger/example";

/**
 * The real blob and tree routes — branch guard, loader, not-found view — over
 * a server that has neither the file nor the folder asked for.
 */
async function open(url: string) {
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          observer.next(
            operation.operationName === "GetLedgerFile"
              ? { data: { getLedgerFile: null } }
              : {
                  errors: [
                    {
                      message: "Synthetic missing directory",
                      extensions: { code: "NOT_FOUND" },
                    },
                  ],
                },
          );
          observer.complete();
        }),
    ),
  });
  const root = createRootRoute({ component: () => <Outlet /> });
  const children = [
    { route: BlobRoute, path: "files/blob/$branch/$" },
    { route: TreeRoute, path: "files/tree/$branch/$" },
  ].map(({ route, path }) =>
    createRoute({
      ...(route.options as object),
      getParentRoute: () => root,
      path: `/ledger/$ledgerOwner/$ledgerName/${path}`,
      component: () => <h1>Page that should not render</h1>,
    } as never),
  );
  const localization = createLocalization();
  const router = createRouter({
    routeTree: root.addChildren(children),
    context: { localization, client } as never,
    history: createMemoryHistory({ initialEntries: [`${ledger}${url}`] }),
  });
  await router.load();
  render(
    <LocalizationProvider localization={localization}>
      <RouterProvider router={router} />
    </LocalizationProvider>,
  );
  client.stop();
  return router;
}

afterEach(cleanup);

const branchMessage =
  "Branch “nobranch” isn't available here. Files are shown from main.";

describe("Files 404 pages", () => {
  it.each([
    [
      "/files/tree/main/nofolder",
      "Folder not found: nofolder",
      "Browse parent directory",
      "/files/tree/main",
    ],
    [
      "/files/blob/main/nope.bean",
      "File not found: nope.bean",
      "Browse parent directory",
      "/files/tree/main",
    ],
    [
      "/files/blob/main/2026/nope.bean",
      "File not found: 2026/nope.bean",
      "Browse parent directory",
      "/files/tree/main/2026",
    ],
    [
      "/files/tree/nobranch",
      branchMessage,
      "Browse files on main",
      "/files/tree/main",
    ],
    [
      "/files/blob/nobranch/main.bean",
      branchMessage,
      "Browse files on main",
      "/files/tree/main",
    ],
    [
      "/files/tree/nobranch/sub",
      branchMessage,
      "Browse files on main",
      "/files/tree/main",
    ],
  ])(
    "%s has one h1 saying what is missing and a link out",
    async (url, heading, way, destination) => {
      const router = await open(url);

      const h1 = await screen.findByRole("heading", { level: 1 });
      expect(h1).toHaveAccessibleName(heading);
      expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
      expect(responseStatus(router)).toBe(404);
      // A link, so it opens in a new tab and copies as a URL.
      expect(screen.getByRole("link", { name: way })).toHaveAttribute(
        "href",
        `${ledger}${destination}`,
      );
      expect(screen.queryByRole("button", { name: way })).toBeNull();
    },
  );

  it("keeps a missing file's path in its title row, not as a second heading", async () => {
    await open("/files/blob/main/2026/nope.bean");

    const h1 = await screen.findByRole("heading", { level: 1 });
    expect(within(h1).queryByRole("link")).toBeNull();
    expect(screen.getByRole("link", { name: "2026" })).toHaveAttribute(
      "href",
      `${ledger}/files/tree/main/2026`,
    );
    expect(screen.getByText("nope.bean")).toBeInTheDocument();
  });
});

describe("the file pane while its file loads or fails", () => {
  it.each([
    ["loading", FileLoadingView],
    ["failed", FileErrorView],
  ])("is headed by the file's path when %s", async (_, View) => {
    await renderLedgerNavigation(
      <LocalizationProvider localization={createLocalization()}>
        <View filePath="2026/card.bean" />
      </LocalizationProvider>,
      "files",
    );

    const [h1, ...others] = screen.getAllByRole("heading", { level: 1 });
    expect(others).toHaveLength(0);
    expect(h1).toHaveTextContent("card.bean");
    expect(within(h1).getByRole("link", { name: "2026" })).toHaveAttribute(
      "href",
      "/ledger/alice/books/files/tree/main/2026",
    );
  });
});
