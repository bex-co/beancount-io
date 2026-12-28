import { act, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

/**
 * The Files uploader's chooser is server-rendered, but its click handler only
 * exists after hydration, and an early click or Enter is dropped rather than
 * replayed (w4/1096). It must look unavailable until then — real SSR markup,
 * real hydration, the real hidden-input click — like the Import and Receipt
 * pickers (w4/266).
 */

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  // The real useHydrated: false on the server and through hydration's first
  // pass, true once hydrated.
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  // Rendered without a router; the page guards unsaved input with one.
  useBlocker: () => ({ status: "idle" }),
  useParams: () => ({
    ledgerOwner: "owner",
    ledgerName: "books",
    _splat: "transactions",
  }),
  useNavigate: () => vi.fn(),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: async () => ({ data: undefined }),
    cache: { evict: () => true, gc: () => [] },
  }),
  useMutation: () => [vi.fn()],
  useQuery: () => ({ data: { getLedgerDirContent: [] } }),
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
  useTranslations: () => ({ t: (key: string) => key }),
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

afterEach(() => vi.restoreAllMocks());

describe("Files upload chooser before and after hydration", () => {
  it("is unavailable in server markup and opens the chooser once hydrated", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    container.innerHTML = renderToString(<UploadFilesPage />);
    const button = [...container.querySelectorAll("button")].find(
      (candidate) => candidate.textContent === "ledgerEditor.chooseYourFiles",
    )!;
    const input =
      container.querySelector<HTMLInputElement>('input[type="file"]')!;
    const comment =
      container.querySelector<HTMLInputElement>("#commit-message")!;

    // Before hydration: honestly unavailable, with its instructions readable.
    expect(button).toBeDisabled();
    expect(input).toBeDisabled();
    expect(comment).toHaveAttribute("readonly");
    expect(comment).toHaveAttribute("aria-busy", "true");
    expect(comment).toHaveClass(
      "aria-busy:opacity-50",
      "aria-busy:cursor-wait",
    );
    comment.focus();
    expect(comment).toHaveFocus();
    expect(container).toHaveTextContent("ledgerEditor.dragFilesHere");

    const recoverable = vi.fn();
    await act(async () => {
      hydrateRoot(container, <UploadFilesPage />, {
        onRecoverableError: recoverable,
      });
    });
    await waitFor(() => expect(button).toBeEnabled());
    expect(input).toBeEnabled();
    expect(comment).not.toHaveAttribute("readonly");
    expect(comment).not.toHaveAttribute("aria-busy");
    await userEvent.setup().type(comment, "First upload comment");
    expect(comment).toHaveValue("First upload comment");

    const choose = vi.spyOn(HTMLInputElement.prototype, "click");
    button.click();
    expect(choose.mock.contexts).toEqual([input]);
    expect(recoverable).not.toHaveBeenCalled();
    container.remove();
  });
});
