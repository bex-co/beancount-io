/**
 * The session ended while files were chosen for Upload Files: the next check
 * for new commits went to sign-in with no notice, and Upload Files came back
 * empty (w5/1441). The page now stays, says so, and uploads the kept files
 * once the reader has signed in again.
 */
import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { GraphQLError } from "graphql";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import {
  CreateLedgerFileDocument,
  GetLatestLedgerCommitDocument,
} from "@/graphql/definitions";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import { renderAfterJournal } from "@/test/render-after-journal";
import UploadFilesPage from "@/features/ledger-editor/upload-files";

const state = vi.hoisted(() => ({
  signedIn: true,
  created: [] as string[],
  mutate: undefined as unknown as (options: {
    variables: Record<string, unknown>;
  }) => Promise<unknown>,
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: async () => ({ data: undefined }),
    cache: { evict: () => true, gc: () => [] },
  }),
  useMutation: () => [state.mutate],
  useQuery: () => ({ data: { getLedgerDirContent: [] } }),
}));
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => () => {},
}));
vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({
    canWrite: true,
    canRead: true,
    isAdmin: false,
  }),
}));
vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => true,
}));
vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));
vi.mock("@/common/components/page-header", () => ({
  PageHeader: () => null,
}));
vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

/** The ledger service, behind the app's own sign-in handling. */
const client = new ApolloClient({
  cache: new InMemoryCache(),
  link: ApolloLink.from([
    authErrorLink,
    new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          if (!state.signedIn) {
            observer.next({
              errors: [
                new GraphQLError("Sign in required", {
                  extensions: { code: "UNAUTHENTICATED" },
                }),
              ],
            });
          } else if (operation.operationName === "CreateLedgerFile") {
            state.created.push(String(operation.variables.path));
            observer.next({
              data: {
                createLedgerFile: {
                  __typename: "LedgerFileContent",
                  name: "march.bean",
                  path: operation.variables.path,
                  sha: "s1",
                  size: 1,
                  type: "file",
                  encoding: "base64",
                  content: null,
                  lastCommitSha: "c2",
                  lastAuthorDate: null,
                  lastCommitterDate: null,
                  notLoaded: [],
                },
              },
            });
          } else {
            observer.next({
              data: {
                getLatestLedgerCommit: { __typename: "Commit", sha: "c1" },
              },
            });
          }
          observer.complete();
        }),
    ),
  ]),
});

/** The layout's check for new commits, every 30 seconds on every page. */
const poll = () =>
  act(async () => {
    await client
      .query({
        query: GetLatestLedgerCommitDocument,
        variables: { ledgerId: "alice/books" },
        fetchPolicy: "network-only",
      })
      .catch(() => {});
  });

const PAGE = "/ledger/alice/books/files/upload/main/receipts";

async function renderUpload() {
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$",
      component: UploadFilesPage,
    },
    PAGE,
  );
  const user = userEvent.setup();
  const choose = (name: string) =>
    user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["2026-01-01 open Assets:Cash\n"], name, { type: "text/plain" }),
    );
  return { user, choose };
}

const notice = () => screen.findByText(/signed out.*save what you typed/i);
const uploadButton = () => screen.getByRole("button", { name: "Upload Files" });

beforeEach(() => {
  state.signedIn = true;
  state.created = [];
  state.mutate = (options) =>
    client.mutate({
      mutation: CreateLedgerFileDocument,
      variables: options.variables as never,
    });
  vi.mocked(hardNavigate).mockClear();
  vi.mocked(toast.error).mockClear();
});

describe("Upload Files when the session ends", () => {
  it("keeps chosen files through a refused check and Upload, then uploads them after sign-in", async () => {
    const { user, choose } = await renderUpload();
    await choose("march.bean");
    await user.type(
      screen.getByRole("textbox", { name: "Upload comment (optional)" }),
      "March statement",
    );

    state.signedIn = false;
    await poll();
    expect(await notice()).toBeVisible();
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(screen.getByText("march.bean")).toBeVisible();

    // Upload is refused the same way: the files, the message and the
    // notice stay, with no failure of their own.
    await user.click(uploadButton());
    await waitFor(() => expect(uploadButton()).toBeEnabled());
    expect(hardNavigate).not.toHaveBeenCalled();
    expect(await notice()).toBeVisible();
    expect(screen.getByText("march.bean")).toBeVisible();
    expect(
      screen.getByRole("textbox", { name: "Upload comment (optional)" }),
    ).toHaveValue("March statement");
    expect(screen.queryByText(/stopped at/i)).toBeNull();
    expect(window.location.pathname).toBe(PAGE);

    state.signedIn = true;
    await user.click(uploadButton());
    expect(await screen.findByRole("heading", { name: "Files" })).toBeVisible();
    expect(state.created).toEqual(["receipts/march.bean"]);
  });

  it("still goes to sign-in with nothing chosen", async () => {
    await renderUpload();
    state.signedIn = false;
    await poll();
    await waitFor(() =>
      expect(hardNavigate).toHaveBeenCalledWith(
        `/auth/login?next=${encodeURIComponent(PAGE)}`,
      ),
    );
    expect(screen.queryByText(/signed out.*save what you typed/i)).toBeNull();
  });
});
