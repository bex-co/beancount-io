import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FilePaneHeader, FilesWorkspace } from "../files-workspace";

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));

const unicodeFile = "Café + notes (1).bean";
const files = ["accounts.bean", "README.md", unicodeFile].map((path) => ({
  __typename: "LedgerFileContent",
  name: path,
  path,
  type: "file",
  sha: path,
  size: 1,
  encoding: "base64",
  content: null,
  lastCommitSha: null,
  lastAuthorDate: null,
  lastCommitterDate: null,
}));

let client: ApolloClient | undefined;
afterEach(() => {
  cleanup();
  client?.stop();
  vi.unstubAllGlobals();
});

async function openFiles(nextFile?: Promise<void>, fromUpload = false) {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          observer.next({
            data:
              operation.operationName === "GetLedgerDirContent"
                ? { getLedgerDirContent: files }
                : { getLedgerErrors: [] },
          });
          observer.complete();
        }),
    ),
  });
  const root = createRootRoute({ component: Outlet });
  const file = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
    loader: ({ params }) =>
      params._splat === "accounts.bean" ? nextFile : undefined,
    component: () => {
      const path = file.useParams()._splat ?? "";
      return (
        <FilesWorkspace
          ledgerId="fixture/books"
          currentPath={path}
          currentType="file"
        >
          <FilePaneHeader key={path} title={path} />
        </FilesWorkspace>
      );
    },
  });
  const upload = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$",
    component: () => (
      <FilesWorkspace ledgerId="fixture/books" currentPath="" currentType="dir">
        <FilePaneHeader title="Upload files" />
      </FilesWorkspace>
    ),
  });
  const directory = createRoute({
    getParentRoute: () => root,
    path: "/ledger/$ledgerOwner/$ledgerName/files/tree/$branch/$",
    component: () => (
      <FilesWorkspace ledgerId="fixture/books" currentPath="" currentType="dir">
        <FilePaneHeader title="Root folder" treeButton={false} />
      </FilesWorkspace>
    ),
  });
  const router = createRouter({
    routeTree: root.addChildren([file, upload, directory]),
    history: createMemoryHistory({
      initialEntries: [
        fromUpload
          ? "/ledger/fixture/books/files/upload/main/"
          : "/ledger/fixture/books/files/blob/main/README.md",
      ],
    }),
  });
  await router.load();
  render(
    <ApolloProvider client={client}>
      <RouterProvider router={router} />
    </ApolloProvider>,
  );
  await screen.findByRole("treeitem", { name: "README.md" });
  const trigger = screen.getByRole("button", { name: "Files" });
  const user = userEvent.setup();
  await user.click(trigger);
  const sheet = screen.getByRole("dialog", { name: "Files" });
  return { trigger, user, sheet };
}

describe("Files sheet focus", () => {
  it("focuses the new file's Files button after Enter on its row", async () => {
    const { user, trigger, sheet } = await openFiles();
    expect(
      within(sheet).getByRole("treeitem", { name: "README.md" }),
    ).toHaveFocus();
    await user.keyboard("{Home}{Enter}");
    await screen.findByRole("heading", { name: "accounts.bean" });
    const newTrigger = screen.getByRole("button", { name: "Files" });
    expect(newTrigger).not.toBe(trigger);
    await waitFor(() => expect(newTrigger).toHaveFocus());
  });

  it("returns focus to the original Files button on Escape", async () => {
    const { trigger, user } = await openFiles();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("hands focus to a file whose pathname needs URL encoding", async () => {
    const { user, sheet } = await openFiles();
    await user.click(
      within(sheet).getByRole("treeitem", { name: unicodeFile }),
    );
    await screen.findByRole("heading", { name: unicodeFile });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Files" })).toHaveFocus(),
    );
  });

  it.each([false, true])(
    "focuses the root folder heading after Enter on the ledger link (from upload: %s)",
    async (fromUpload) => {
      const { user, sheet } = await openFiles(undefined, fromUpload);
      const root = within(sheet).getByRole("link", { name: "books" });
      act(() => root.focus());
      await user.keyboard("{Enter}");
      const heading = await screen.findByRole("heading", {
        name: "Root folder",
      });
      await waitFor(() => expect(heading).toHaveFocus());
    },
  );

  it("hands focus to the Upload Files pane's Files button", async () => {
    const { user, sheet, trigger } = await openFiles();
    await user.click(within(sheet).getByRole("link", { name: "Upload Files" }));
    await screen.findByRole("heading", { name: "Upload files" });
    const newTrigger = screen.getByRole("button", { name: "Files" });
    expect(newTrigger).not.toBe(trigger);
    await waitFor(() => expect(newTrigger).toHaveFocus());
  });

  it("moves focus to the new Files button when the next file finishes loading", async () => {
    let finish = () => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const { user, sheet, trigger } = await openFiles(pending);
    await user.click(
      within(sheet).getByRole("treeitem", { name: "accounts.bean" }),
    );
    await waitFor(() => expect(trigger).toHaveFocus());
    await act(async () => finish());
    await screen.findByRole("heading", { name: "accounts.bean" });
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Files" })).toHaveFocus(),
    );
  });

  it("keeps the focus request when the source workspace unmounts", async () => {
    const { user, sheet, trigger } = await openFiles(undefined, true);
    await user.click(
      within(sheet).getByRole("treeitem", { name: "accounts.bean" }),
    );
    await screen.findByRole("heading", { name: "accounts.bean" });
    expect(trigger).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Files" })).toHaveFocus(),
    );
  });
});
