import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import {
  Outlet,
  RouterProvider,
  createBrowserHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import type { GetLedgerFileQuery } from "@/graphql/definitions";
import { FileMetadataBar } from "../non-text-file-views";

const file: NonNullable<GetLedgerFileQuery["getLedgerFile"]> = {
  __typename: "LedgerFileContent",
  name: "2026 q1.bean",
  path: "books/2026 q1.bean",
  sha: "synthetic-blob",
  size: 28,
  type: "file",
  encoding: "base64",
  content: "",
  lastCommitSha: "0640cc12d4e5f6a7b8c90123456789abcdef0123",
  lastAuthorDate: null,
  lastCommitterDate: null,
};

afterEach(cleanup);

/**
 * The hash in a file's footer opens Version History at the commit that last
 * changed the file. The commit page reads the `#diff-file-…` fragment when it
 * mounts, so the fragment must be in the address by then.
 */
describe("the last commit's hash in a file's footer", () => {
  it("opens that commit in Version History at the file's diff", async () => {
    window.history.replaceState(
      null,
      "",
      "/ledger/alice/books/files/blob/main/books/2026%20q1.bean",
    );
    const opened: Array<{ path: string; hash: string }> = [];
    const root = createRootRoute({ component: () => <Outlet /> });
    const router = createRouter({
      routeTree: root.addChildren([
        createRoute({
          getParentRoute: () => root,
          path: "/ledger/$ledgerOwner/$ledgerName/files/blob/$branch/$",
          component: () => <FileMetadataBar fileContent={file} />,
        }),
        createRoute({
          getParentRoute: () => root,
          path: "/ledger/$ledgerOwner/$ledgerName/commit/$commitSha",
          component: function CommitPage() {
            if (opened.length === 0) {
              opened.push({
                path: window.location.pathname,
                hash: window.location.hash,
              });
            }
            return <p>commit page</p>;
          },
        }),
      ]),
      history: createBrowserHistory(),
    });
    await router.load();
    render(<RouterProvider router={router} />);

    fireEvent.click(
      await screen.findByRole("link", {
        name: "Open commit 0640cc12 in Version History",
      }),
    );
    await screen.findByText("commit page");
    expect(opened).toEqual([
      {
        path: "/ledger/alice/books/commit/0640cc12d4e5f6a7b8c90123456789abcdef0123",
        hash: "#diff-file-books%2F2026%20q1.bean",
      },
    ]);
  });
});
