/**
 * Files chosen on Upload Files and not uploaded yet were lost to Back,
 * Cancel or a reload without a word (w3-routine/675). The page now asks first, as
 * New Entry does (w5/1166). An empty page, a finished upload and a batch
 * still uploading (which carries on, w4/305) leave at once.
 */
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  pressBack,
  reloadIsWarned,
  renderAfterJournal,
} from "@/test/render-after-journal";
import UploadFilesPage from "@/features/ledger-editor/upload-files";

const mutate = vi.hoisted(() => vi.fn());

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: async () => ({ data: undefined }),
    cache: { evict: () => true, gc: () => [] },
  }),
  useMutation: () => [mutate],
  useQuery: () => ({ data: { getLedgerDirContent: [] } }),
}));
// The refresh after a write has its own suite (w5/1230).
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

async function renderUpload() {
  await renderAfterJournal(
    {
      path: "/ledger/$ledgerOwner/$ledgerName/files/upload/$branch/$",
      component: UploadFilesPage,
    },
    "/ledger/alice/books/files/upload/main/receipts",
  );
  const user = userEvent.setup();
  const choose = (name: string) =>
    user.upload(
      document.querySelector<HTMLInputElement>('input[type="file"]')!,
      new File(["2026-01-01 open Assets:Cash\n"], name, { type: "text/plain" }),
    );
  return { user, choose };
}

const uploadButton = () => screen.getByRole("button", { name: "Upload Files" });

beforeEach(() => {
  mutate.mockReset();
  mutate.mockResolvedValue({ data: {} });
});

describe("Upload Files on Back, Cancel and reload", () => {
  it("asks before Back, Cancel or a reload throws away chosen files", async () => {
    const { user, choose } = await renderUpload();
    expect(reloadIsWarned()).toBe(false);

    await choose("march.bean");
    expect(screen.getByText("march.bean")).toBeVisible();
    expect(reloadIsWarned()).toBe(true);

    await user.click(screen.getByRole("link", { name: "Cancel" }));
    expect(
      await screen.findByRole("dialog", { name: "Discard what you typed?" }),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(window.location.pathname).toBe(
      "/ledger/alice/books/files/upload/main/receipts",
    );
    expect(screen.getByText("march.bean")).toBeVisible();

    pressBack();
    await user.click(await screen.findByRole("button", { name: "Discard" }));
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
  });

  it("leaves for Files without asking once the upload is done", async () => {
    const { user, choose } = await renderUpload();
    await choose("march.bean");
    await user.type(
      screen.getByRole("textbox", { name: "Upload comment (optional)" }),
      "March statement",
    );
    await user.click(uploadButton());
    expect(await screen.findByRole("heading", { name: "Files" })).toBeVisible();
    expect(mutate).toHaveBeenCalledOnce();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("lets Back leave a batch that is still uploading (w4/305)", async () => {
    mutate.mockImplementationOnce(() => new Promise(() => {}));
    const { user, choose } = await renderUpload();
    await choose("march.bean");
    await user.click(uploadButton());
    await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
    const cancel = screen.getByRole("link", { name: "Cancel" });
    expect(cancel).toHaveAttribute("aria-disabled", "true");
    expect(cancel).not.toHaveAttribute("href");

    pressBack();
    expect(
      await screen.findByRole("heading", { name: "Journal" }),
    ).toBeVisible();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});
