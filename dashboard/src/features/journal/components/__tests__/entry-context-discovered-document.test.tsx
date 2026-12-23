import { fireEvent, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * w5/m15: a document the ledger's `option "documents"` folder supplies has no
 * line in the ledger's files. Its Entry Context ended on "The requested
 * resource could not be found." with a Try Again that never succeeded; the
 * API now answers with `document_file`, and the panel shows the entry
 * read-only with a link to its file.
 */
const FILE = "docs/Expenses/Food/Coffee/2026-08-05.coffee receipt.txt";

const mocks = vi.hoisted(() => ({
  contextData: null as Record<string, unknown> | null,
}));

vi.mock("@apollo/client/react", () => ({
  useQuery: () => ({
    data: mocks.contextData
      ? { getLedgerEntryContext: mocks.contextData }
      : undefined,
    loading: false,
    error: undefined,
  }),
  useMutation: () => [vi.fn(), {}],
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    t: (key: string, params?: Record<string, string>) =>
      params ? `${key} ${JSON.stringify(params)}` : key,
    i18n: { language: "en" },
  }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({ canWrite: true }),
}));

vi.mock("@/common/hooks/use-file-navigate", () => ({
  useFileNavigate: () => vi.fn(),
}));

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useLedgerWriteRefresh: () => vi.fn(),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => false,
}));

vi.mock("@/common/hooks/use-mobile", () => ({
  useIsMobile: () => false,
}));

vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    ariaLabel,
    value,
  }: {
    ariaLabel: string;
    value: string;
  }) => <textarea aria-label={ariaLabel} value={value} readOnly />,
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

vi.mock("@/common/hooks/use-write-outcome", () => ({
  useWriteOutcome: () => ({ snapshot: () => null, report: async () => false }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { renderLedgerNavigation } from "@/test/render-ledger-navigation";
import { EntryContextPanel } from "../entry-context-panel";

const discovered = {
  entry: {
    directive_type: "Document",
    date: "2026-08-05",
    account: "Expenses:Food:Coffee",
    filename: FILE,
    entry_hash: "82aa2d66".padEnd(32, "0"),
  },
  slice: "",
  sha256sum: "",
  balances_before: null,
  balances_after: null,
  managed_source: null,
  generated_from: null,
  document_file: FILE,
};

const WRITTEN =
  '2026-08-04 document Expenses:Food:Coffee "docs/manual receipt.txt"';
const written = {
  ...discovered,
  entry: {
    ...discovered.entry,
    date: "2026-08-04",
    filename: "docs/manual receipt.txt",
    meta: { filename: "main.bean", lineno: 103 },
  },
  slice: WRITTEN,
  sha256sum: "f".repeat(64),
  document_file: null,
};

/** The panel in a ledger page, with the real router behind its links. */
function renderPanel(onSourceNavigate = vi.fn()) {
  return renderLedgerNavigation(
    <EntryContextPanel
      entryHash={discovered.entry.entry_hash}
      ledgerId="alice/books"
      onSourceNavigate={onSourceNavigate}
    />,
    "journal",
  ).then((rendered) => ({ ...rendered, onSourceNavigate }));
}

describe("Entry Context for a document the documents folder supplies", () => {
  beforeEach(() => {
    mocks.contextData = discovered;
  });

  it("shows its date, account and file, read-only", async () => {
    await renderPanel();
    expect(screen.getByTestId("entry-discovered-document")).toBeVisible();
    expect(
      screen.getByText("journal.discoveredDocumentExplanation"),
    ).toBeVisible();
    expect(screen.getByText("August 5, 2026")).toBeVisible();
    expect(screen.getByText("Expenses:Food:Coffee")).toBeVisible();
    // No source text to edit, save or delete, and no error to retry.
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByText("journal.editSource")).not.toBeInTheDocument();
    expect(screen.queryByText("common.save")).not.toBeInTheDocument();
    expect(screen.queryByText("common.delete")).not.toBeInTheDocument();
    expect(screen.queryByText("common.tryAgain")).not.toBeInTheDocument();
    expect(screen.queryByText("journal.entryLocation")).not.toBeInTheDocument();
  });

  it("links to the file in Files, telling its owner it leaves", async () => {
    const { onSourceNavigate, router } = await renderPanel();
    const link = screen.getByRole("link", {
      name: `journal.openDocumentInFiles ${JSON.stringify({ file: FILE })}`,
    });
    expect(link).toHaveTextContent(FILE);
    const blob = `/ledger/alice/books/files/blob/main/${FILE.split("/")
      .map(encodeURIComponent)
      .join("/")}`;
    expect(link).toHaveAttribute("href", blob);
    fireEvent.click(link);
    expect(onSourceNavigate).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(router.state.location.href).toBe(blob));
  });

  it("keeps a document line written in the ledger editable, as before", async () => {
    mocks.contextData = written;
    await renderPanel();
    expect(
      screen.queryByTestId("entry-discovered-document"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("textbox", { name: "journal.entrySource" }),
    ).toHaveValue(WRITTEN);
    expect(screen.getByText("common.delete")).toBeVisible();
    expect(screen.getByText("common.save")).toBeVisible();
    expect(screen.getByText("main.bean:103")).toBeVisible();
  });
});
