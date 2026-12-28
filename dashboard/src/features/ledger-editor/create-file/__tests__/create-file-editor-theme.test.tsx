import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * A new file is drafted in the Beancount editor themes, as an existing file
 * is shown: Monaco's stock `light` drew every date red and every currency
 * and tag black (w5/1296). The themes colour Beancount tokens only, so a
 * Markdown draft keeps Monaco's own colours under the same theme.
 */

const state = vi.hoisted(() => ({ dark: false }));

vi.mock("@tanstack/react-router", () => ({
  useRouter: () => undefined,
  useHydrated: () => true,
  Link: ({
    children,
    disabled,
  }: {
    children: React.ReactNode;
    disabled?: boolean;
  }) => (
    <a
      href={disabled ? undefined : "#files"}
      role="link"
      aria-disabled={disabled || undefined}
    >
      {children}
    </a>
  ),
  useParams: () => ({ ledgerOwner: "owner", ledgerName: "books", _splat: "" }),
  useNavigate: () => vi.fn(),
  useBlocker: () => ({ status: "idle", reset: vi.fn(), proceed: vi.fn() }),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: async () => ({ data: undefined }),
    cache: { evict: () => true, gc: () => [] },
  }),
  useMutation: () => [vi.fn()],
  // The folder has been read and holds nothing yet.
  useQuery: () => ({ data: { getLedgerDirContent: [] } }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/common/lib/errors/error-message", () => ({
  useErrorMessage: () => (error: unknown) => String(error),
}));

vi.mock("@/common/providers/theme-provider", () => ({
  useIsDarkTheme: () => state.dark,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerName: "books" }),
}));

vi.mock("@/common/hooks/use-ledger-permission", () => ({
  useLedgerPermission: () => ({
    canWrite: true,
    canRead: true,
    isAdmin: false,
  }),
}));

// The theme and language the page hands Monaco.
vi.mock("@/common/components/monaco-editor", () => ({
  MonacoEditor: ({
    value,
    onChange,
    language,
    theme,
  }: {
    value: string;
    onChange?: (value: string | undefined) => void;
    language?: string;
    theme?: string;
  }) => (
    <textarea
      aria-label="file-content"
      data-language={language}
      data-theme={theme}
      value={value}
      onChange={(e) => onChange?.(e.target.value)}
    />
  ),
}));

vi.mock("@/common/lib/editor/monaco-beancount-language-vscode", () => ({
  registerBeancountLanguage: vi.fn(),
}));

vi.mock("@/common/components/page-header", () => ({
  PageHeader: () => <div>header</div>,
}));

vi.mock("@/common/components/related-links", () => ({
  RelatedLinks: () => null,
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

vi.mock(
  "../../shared/components/files-workspace",
  () => import("../../shared/components/__tests__/files-workspace-stub"),
);
vi.mock("../../shared/components/ledger-file-breadcrumb", () => ({
  default: ({ path }: { path?: string }) => <span>{path}</span>,
}));

import CreateFilePage from "../index";

const ENTRY = '2026-08-15 * "Dividend" #income\n  Assets:Cash  10.00 EUR\n';

/** Name the draft in the tree and open it in the editor. */
function nameDraft(filename: string) {
  const name = screen.getByPlaceholderText("ledgerEditor.nameYourFile");
  fireEvent.change(name, { target: { value: filename } });
  fireEvent.keyDown(name, { key: "Enter" });
  return screen.getByLabelText("file-content");
}

describe("Create File editor theme (w5/1296)", () => {
  beforeEach(() => {
    state.dark = false;
  });

  it.each([
    [false, "beancount-light"],
    [true, "beancount-dark"],
  ])("drafts a .bean file in the Beancount theme (dark: %s)", (dark, theme) => {
    state.dark = dark;
    render(<CreateFilePage />);
    const editor = nameDraft("draft.bean");
    expect(editor).toHaveAttribute("data-language", "beancount");
    expect(editor).toHaveAttribute("data-theme", theme);
  });

  it.each([
    [false, "beancount-light"],
    [true, "beancount-dark"],
  ])(
    "drafts a .md file as Markdown on the same surface (dark: %s)",
    (dark, theme) => {
      state.dark = dark;
      render(<CreateFilePage />);
      const editor = nameDraft("notes.md");
      expect(editor).toHaveAttribute("data-language", "markdown");
      expect(editor).toHaveAttribute("data-theme", theme);
    },
  );

  it("keeps the text when a draft is renamed between .md and .bean", () => {
    render(<CreateFilePage />);
    fireEvent.change(nameDraft("notes.md"), { target: { value: ENTRY } });

    fireEvent.doubleClick(screen.getByRole("treeitem"));
    const editor = nameDraft("draft.bean");
    expect(editor).toHaveValue(ENTRY);
    expect(editor).toHaveAttribute("data-language", "beancount");
    expect(editor).toHaveAttribute("data-theme", "beancount-light");

    fireEvent.doubleClick(screen.getByRole("treeitem"));
    const back = nameDraft("notes.md");
    expect(back).toHaveValue(ENTRY);
    expect(back).toHaveAttribute("data-language", "markdown");
  });
});
