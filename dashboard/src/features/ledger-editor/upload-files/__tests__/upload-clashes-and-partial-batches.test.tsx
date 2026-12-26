import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => undefined,
  // The page guards unsaved input with a router blocker (w3-routine/675).
  useBlocker: () => ({ status: "idle" }),
  useHydrated: () => true,
  useParams: () => ({
    ledgerOwner: "owner",
    ledgerName: "books",
    _splat: "transactions",
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => (
    <a href="#files">{children}</a>
  ),
}));

const { mutate, refreshAfterWrite } = vi.hoisted(() => ({
  mutate: vi.fn(),
  refreshAfterWrite: vi.fn(),
}));
// Once per batch that wrote anything (w5/1230); the hook has its own suite.
vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => refreshAfterWrite,
}));
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: async () => ({ data: undefined }),
    cache: { evict: () => true, gc: () => [] },
  }),
  useMutation: () => [mutate],
  // The target folder already holds main.bean.
  useQuery: () => ({
    data: { getLedgerDirContent: [{ name: "main.bean" }, { name: "books" }] },
  }),
}));

vi.mock("@/common/lib/errors/error-message", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useErrorMessage: () => () => "the server refused it",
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

vi.mock("@/common/hooks/use-translations", () => ({
  // Interpolate, so the per-row remove label still names its own file.
  useTranslations: () => ({
    t: (key: string, vars?: Record<string, unknown>) =>
      vars ? `${key} ${Object.values(vars).join(" ")}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));

vi.mock("@/common/components/page-header", () => ({
  PageHeader: () => <div>header</div>,
}));

vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

// The Files workspace around the page: its real new-file row, without the
// tree's router and Apollo reads (the tree has its own tests).
vi.mock(
  "@/features/ledger-editor/shared/components/files-workspace",
  () =>
    import("@/features/ledger-editor/shared/components/__tests__/files-workspace-stub"),
);
vi.mock(
  "@/features/ledger-editor/shared/components/ledger-file-breadcrumb",
  () => ({
    default: ({ path }: { path?: string }) => <span>{path}</span>,
  }),
);

import UploadFilesPage from "@/features/ledger-editor/upload-files";

const file = (name: string, body: string) =>
  new File([body], name, { type: "text/plain" });

/**
 * Stages `files` on the page's file input the way a browser does: the FileList
 * the change event carries is live, and assigning `value` empties it.
 */
function choose(files: File[]) {
  const input = document.querySelector(
    'input[type="file"]',
  ) as HTMLInputElement;

  let staged = files;
  Object.defineProperty(input, "files", {
    configurable: true,
    get: () => ({
      length: staged.length,
      item: (index: number) => staged[index] ?? null,
      [Symbol.iterator]: function* () {
        yield* staged;
      },
    }),
  });
  Object.defineProperty(input, "value", {
    configurable: true,
    get: () => (staged.length > 0 ? staged[0].name : ""),
    // Resetting the input clears the very FileList the event handed out.
    set: () => {
      staged = [];
    },
  });

  fireEvent.change(input);
}

const upload = () =>
  screen.getByRole("button", { name: "ledgerEditor.uploadFiles" });
const stagedNames = () =>
  screen
    .getAllByRole("button", { name: /^ledgerEditor\.removeSelectedFile / })
    .map((button) =>
      button
        .getAttribute("aria-label")!
        .replace("ledgerEditor.removeSelectedFile ", ""),
    );
const sentPaths = () =>
  mutate.mock.calls.map(([options]) => options.variables.path);

beforeEach(() => {
  vi.clearAllMocks();
  mutate.mockResolvedValue({ data: {} });
});

afterEach(cleanup);

describe("Upload Files portable twins (w2/113)", () => {
  it.each(["MAIN.BEAN", "Main.bean", "ma\u200bin.bean"])(
    "names main.bean as the existing spelling of %j and keeps upload disabled",
    (name) => {
      render(<UploadFilesPage />);
      choose([file(name, "synthetic")]);

      expect(
        screen.getByText("ledgerEditor.fileExistsAs main.bean"),
      ).toBeInTheDocument();
      expect(
        screen.queryByText("ledgerEditor.fileAlreadyExists"),
      ).not.toBeInTheDocument();
      expect(upload()).toBeDisabled();
      fireEvent.click(upload());
      expect(mutate).not.toHaveBeenCalled();
    },
  );

  it("names the twin the server refused instead of advising a refresh", async () => {
    mutate.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [
          {
            message:
              "File conflict: transactions/other.bean already exists as transactions/Other.bean",
            extensions: { code: "CONFLICT" },
          },
        ],
      }),
    );
    render(<UploadFilesPage />);
    choose([file("other.bean", "synthetic")]);
    fireEvent.click(upload());

    expect(
      await screen.findByText(
        /ledgerEditor\.uploadStoppedAt other\.bean ledgerEditor\.fileExistsAs transactions\/Other\.bean/,
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText(/the server refused it/)).not.toBeInTheDocument();
    expect(stagedNames()).toEqual(["other.bean"]);
    // Nothing was written, so nothing is refreshed.
    expect(refreshAfterWrite).not.toHaveBeenCalled();
  });
});

describe("Upload Files names the server cannot store (w2/127)", () => {
  it("flags qa:up.txt before the upload and keeps it disabled", () => {
    render(<UploadFilesPage />);
    choose([file("qa:up.txt", "synthetic"), file("fine.txt", "synthetic")]);

    expect(
      screen.getByText(/^ledgerEditor\.portableFileName/),
    ).toBeInTheDocument();
    expect(
      screen.getByText("ledgerEditor.removeNonPortableFiles"),
    ).toBeInTheDocument();
    expect(upload()).toBeDisabled();
    fireEvent.click(upload());
    expect(mutate).not.toHaveBeenCalled();
  });
});

describe("Upload Files unsafe source paths", () => {
  it.each([
    ["a\\b.txt", "ledgerEditor.backslashFilePath"],
    [".GiT", "ledgerEditor.gitFilePathNotAllowed"],
  ])(
    "explains why %j cannot be uploaded before reading it",
    (name, message) => {
      render(<UploadFilesPage />);
      choose([file(name, "synthetic"), file("fine.txt", "synthetic")]);

      expect(screen.getByText(message)).toBeInTheDocument();
      expect(upload()).toBeDisabled();
      fireEvent.click(upload());
      expect(mutate).not.toHaveBeenCalled();
      fireEvent.click(
        screen.getByRole("button", {
          name: `ledgerEditor.removeSelectedFile ${name}`,
        }),
      );
      expect(upload()).toBeEnabled();
    },
  );

  it("keeps a refused upload staged with the localized reason", async () => {
    mutate.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [
          {
            message:
              'File path "transactions/fine.txt" is inside .git, which can\'t be read or written',
            extensions: { code: "BAD_USER_INPUT", field: "path" },
          },
        ],
      }),
    );
    render(<UploadFilesPage />);
    choose([file("fine.txt", "synthetic")]);
    fireEvent.click(upload());

    expect(
      await screen.findByText(
        /ledgerEditor\.uploadStoppedAt fine\.txt ledgerEditor\.gitFilePathNotAllowed/,
      ),
    ).toBeInTheDocument();
    expect(stagedNames()).toEqual(["fine.txt"]);
  });
});

describe("Upload Files clashes, duplicates and partial batches (w3-routine/563)", () => {
  it("keeps each unloaded path visible after a successful batch", async () => {
    mutate.mockResolvedValueOnce({
      data: {
        createLedgerFile: {
          notLoaded: ["transactions/a.bean", "years/b.bean"],
        },
      },
    });
    render(<UploadFilesPage />);
    choose([file("a.bean", "a"), file("bank.csv", "b")]);
    fireEvent.click(upload());

    const warning = await screen.findByRole("alert");
    expect(warning).toHaveTextContent(
      "ledgerEditor.fileNotLoaded transactions/a.bean",
    );
    expect(warning).toHaveTextContent(
      "ledgerEditor.fileNotLoaded years/b.bean",
    );
    await waitFor(() => expect(upload()).toBeDisabled());
    expect(sentPaths()).toEqual([
      "transactions/a.bean",
      "transactions/bank.csv",
    ]);
    // Two commits, one refresh for the batch.
    expect(refreshAfterWrite).toHaveBeenCalledTimes(1);
    expect(
      screen.getByRole("link", { name: "common.relatedLinks.files" }),
    ).toBeEnabled();
  });

  it("flags a name the folder already has and keeps upload disabled", () => {
    render(<UploadFilesPage />);
    choose([file("main.bean", "synthetic"), file("new.bean", "synthetic")]);

    expect(
      screen.getByText("ledgerEditor.fileAlreadyExists"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("ledgerEditor.removeExistingFiles"),
    ).toBeInTheDocument();
    expect(upload()).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", {
        name: "ledgerEditor.removeSelectedFile main.bean",
      }),
    );
    expect(upload()).toBeEnabled();
  });

  it("keeps one row when the same file is chosen twice, the later pick winning", () => {
    render(<UploadFilesPage />);
    choose([file("a.bean", "first")]);
    choose([file("b.bean", "other"), file("a.bean", "second")]);

    expect(stagedNames()).toEqual(["a.bean", "b.bean"]);
  });

  it("names the file a batch stopped at, drops what landed, and retries only the rest", async () => {
    mutate.mockImplementation(async ({ variables }) => {
      if (variables.path === "transactions/b.bean") {
        throw new Error("repository file already exists");
      }
      return { data: {} };
    });
    render(<UploadFilesPage />);
    choose([file("a.bean", "a"), file("b.bean", "b"), file("c.bean", "c")]);

    fireEvent.click(upload());

    expect(
      await screen.findByText(
        "ledgerEditor.uploadStoppedAt b.bean the server refused it",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("ledgerEditor.uploadedBeforeFailure a.bean"),
    ).toBeInTheDocument();
    expect(sentPaths()).toEqual(["transactions/a.bean", "transactions/b.bean"]);
    expect(stagedNames()).toEqual(["b.bean", "c.bean"]);
    // a.bean landed, so the ledger's pages read it.
    expect(refreshAfterWrite).toHaveBeenCalledTimes(1);

    mutate.mockClear();
    mutate.mockResolvedValue({ data: {} });
    fireEvent.click(upload());

    await waitFor(() =>
      expect(sentPaths()).toEqual([
        "transactions/b.bean",
        "transactions/c.bean",
      ]),
    );
  });
});
