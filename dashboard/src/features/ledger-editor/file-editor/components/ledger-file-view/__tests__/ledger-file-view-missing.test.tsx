import type * as React from "react";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  discardFileDrafts,
  unsavedFiles,
  useFileDraft,
} from "../../../../shared/hooks/use-file-drafts";
import { FilesWorkspaceContext } from "../../../../shared/hooks/use-files-workspace";
import LedgerFileView from "../index";

// The post-write error check (w3-routine/640) has its own suite.
vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));

const mocks = vi.hoisted(() => ({
  queryResult: {
    data: undefined as
      | { getLedgerFile: null | { content: string; sha: string } }
      | undefined,
    loading: false,
    error: undefined as Error | undefined,
  },
  fileNavigate: vi.fn(),
  navigate: vi.fn(),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ query: async () => ({ data: {} }) }),
  useQuery: () => mocks.queryResult,
  useMutation: () => [vi.fn(), {}],
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useParams: () => ({
    ledgerOwner: "open_ledger",
    ledgerName: "example",
    branch: "main",
    _splat: "qa-missing-file.bean",
  }),
  // The pane's title row links its folders, and the missing file its parent.
  Link: ({
    children,
    to,
    params,
    ref,
  }: {
    children: React.ReactNode;
    to: string;
    params: Record<string, string>;
    ref?: React.Ref<HTMLAnchorElement>;
  }) => (
    <a
      ref={ref}
      href={to.replace(
        /\$(\w*)/g,
        (_, name: string) => params[name || "_splat"],
      )}
    >
      {children}
    </a>
  ),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params?.path ? `${key}:${params.path}` : key,
  }),
}));

vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => mocks.fileNavigate,
}));

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
  useLedgerWriteRefresh: () => vi.fn(),
}));

vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (error: unknown) => String(error),
}));

vi.mock("../file-content-view", () => ({
  FileContentView: () => <div data-testid="file-content" />,
}));

describe("LedgerFileView missing vs failed file", () => {
  beforeEach(() => {
    mocks.fileNavigate.mockReset();
    mocks.queryResult.data = undefined;
    mocks.queryResult.loading = false;
    mocks.queryResult.error = undefined;
  });

  it("heads a settled null file with File not found and links its parent folder", () => {
    mocks.queryResult.data = { getLedgerFile: null };

    render(
      <LedgerFileView
        ledgerId="open_ledger/example"
        filePath="2026/qa-missing-file.bean"
      />,
    );

    // One h1, saying what happened; the title row keeps the path.
    const [h1, ...others] = screen.getAllByRole("heading", { level: 1 });
    expect(others).toHaveLength(0);
    expect(h1).toHaveTextContent(
      "ledgerEditor.fileNotFound:2026/qa-missing-file.bean",
    );
    expect(
      screen.queryByText("ledgerEditor.failedToLoadFileContent"),
    ).not.toBeInTheDocument();
    expect(screen.queryByText("common.tryAgain")).not.toBeInTheDocument();

    expect(
      screen.getByRole("link", { name: "ledgerEditor.browseParentDirectory" }),
    ).toHaveAttribute(
      "href",
      "/ledger/open_ledger/example/files/tree/main/2026",
    );
  });

  it("keeps an unsaved edit to a file that is gone, to copy or discard", async () => {
    mocks.queryResult.data = { getLedgerFile: null };
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const ledgerId = "open_ledger/example";
    let setDraft: ReturnType<typeof useFileDraft>[1] = () => {};
    function Hold() {
      setDraft = useFileDraft("qa-missing-file.bean")[1];
      return null;
    }
    render(
      <FilesWorkspaceContext.Provider
        value={{ ledgerId, currentPath: "", currentType: "dir" }}
      >
        <Hold />
        <LedgerFileView ledgerId={ledgerId} filePath="qa-missing-file.bean" />
      </FilesWorkspaceContext.Provider>,
    );
    expect(
      screen.queryByRole("textbox", { name: "ledgerEditor.goneFileDraft" }),
    ).toBeNull();
    act(() =>
      setDraft({
        content: "2026-01-01 open Assets:Cash",
        base: { sha: "s" } as never,
        dirty: true,
      }),
    );

    const text = screen.getByRole("textbox", {
      name: "ledgerEditor.goneFileDraft",
    });
    expect(text).toHaveValue("2026-01-01 open Assets:Cash");
    expect(text).toHaveAttribute("readonly");
    fireEvent.click(
      screen.getByRole("button", { name: "ledgerEditor.copyMyEdit" }),
    );
    expect(writeText).toHaveBeenCalledWith("2026-01-01 open Assets:Cash");

    // Discarding asks first, then drops it from the workspace's unsaved files.
    fireEvent.click(
      screen.getByRole("button", { name: "common.discardDraft" }),
    );
    const question = await screen.findByRole("dialog");
    expect(unsavedFiles(ledgerId)).toEqual(["qa-missing-file.bean"]);
    fireEvent.click(
      within(question).getByRole("button", { name: "common.discardDraft" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(unsavedFiles(ledgerId)).toEqual([]);
    expect(
      screen.queryByRole("textbox", { name: "ledgerEditor.goneFileDraft" }),
    ).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole("link", {
          name: "ledgerEditor.browseParentDirectory",
        }),
      ).toHaveFocus(),
    );
    discardFileDrafts(ledgerId);
  });

  it("keeps retry for genuine query failures", () => {
    mocks.queryResult.error = new Error("network");

    render(
      <LedgerFileView ledgerId="open_ledger/example" filePath="main.bean" />,
    );

    expect(
      screen.getByText("ledgerEditor.failedToLoadFileContent"),
    ).toBeInTheDocument();
    expect(screen.getByText("common.tryAgain")).toBeInTheDocument();
    expect(
      screen.queryByText(/ledgerEditor.fileNotFound/),
    ).not.toBeInTheDocument();
  });

  it("renders file content when the query returns a file", () => {
    mocks.queryResult.data = {
      getLedgerFile: { content: "abc", sha: "sha" },
    };

    render(
      <LedgerFileView ledgerId="open_ledger/example" filePath="main.bean" />,
    );

    expect(screen.getByTestId("file-content")).toBeInTheDocument();
  });

  it("does not claim not-found while the query payload is unresolved", () => {
    mocks.queryResult.data = undefined;

    render(
      <LedgerFileView
        ledgerId="open_ledger/example"
        filePath="qa-missing-file.bean"
      />,
    );

    expect(
      screen.getByText("ledgerEditor.loadingFileContent"),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/ledgerEditor.fileNotFound/),
    ).not.toBeInTheDocument();
  });
});
