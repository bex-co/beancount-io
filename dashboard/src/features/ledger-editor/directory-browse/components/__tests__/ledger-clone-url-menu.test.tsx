import { MockedProvider } from "@apollo/client/testing/react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import { toast } from "sonner";
import { GetLedgerArchiveDownloadUrlDocument } from "@/graphql/definitions";
import LedgerCloneUrlMenu from "../ledger-clone-url-menu";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn() },
}));

const viewer = vi.hoisted(() => ({
  authStatus: "signed-in",
  signUpOpen: true,
  next: "/ledger/alice/books/files/tree/main/statements?lang=fa#L4",
}));

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({
    children,
    to,
    search,
  }: {
    children: React.ReactNode;
    to: string;
    search?: { next: string };
  }) => (
    <a href={search ? `${to}?${new URLSearchParams(search)}` : to}>
      {children}
    </a>
  ),
}));

vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => viewer.authStatus === "signed-in",
}));

vi.mock("@/common/hooks/use-auth-status", () => ({
  useAuthStatus: () => viewer.authStatus,
}));

vi.mock("@/common/hooks/use-deployment-info", () => ({
  useDeploymentInfo: () => ({ signUpOpen: viewer.signUpOpen }),
}));

vi.mock("@/common/hooks/use-safe-return-path", () => ({
  useSafeReturnPath: () => viewer.next,
}));

const ledgerUrls = vi.hoisted(() => ({
  httpUrl: "https://example.com/git/alice/books.git",
  sshUrl: "git@example.com:alice/books.git" as string | null,
}));

vi.mock("@/common/providers/ledger-provider", () => ({
  useLedger: () => ({ ledgerData: ledgerUrls }),
}));

const LEDGER_ID = "alice/books";

const archiveRequest = {
  query: GetLedgerArchiveDownloadUrlDocument,
  variables: { ledgerId: LEDGER_ID },
};

const successResult = {
  data: {
    getLedgerArchiveDownloadUrl: {
      __typename: "LedgerArchiveDownloadUrlType",
      downloadUrl: "https://example.com/archive.zip",
    },
  },
};

const openDownloadMenu = async (
  user: ReturnType<typeof userEvent.setup>,
): Promise<HTMLElement> => {
  await user.click(screen.getByRole("button", { name: /git clone/i }));
  return screen.findByRole("button", { name: /download zip/i });
};

it("reports the clone URL copy failure when clipboard writes are denied", async () => {
  const user = userEvent.setup();
  const writeText = vi
    .spyOn(navigator.clipboard, "writeText")
    .mockRejectedValue(
      new DOMException("Clipboard write blocked", "NotAllowedError"),
    );
  render(
    <MockedProvider>
      <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
    </MockedProvider>,
  );
  await user.click(screen.getByRole("button", { name: /git clone/i }));
  await user.click(screen.getByRole("button", { name: "Copy SSH clone URL" }));

  expect(writeText).toHaveBeenCalledWith(ledgerUrls.sshUrl);
  expect(toast.error).toHaveBeenCalledWith("Failed to copy");
});

it.each(["SSH", "HTTP"])(
  "confirms a successful %s copy without renaming the button",
  async (protocol) => {
    const user = userEvent.setup();
    const writeText = vi
      .spyOn(navigator.clipboard, "writeText")
      .mockResolvedValue(undefined);
    vi.mocked(toast.success).mockClear();
    render(
      <MockedProvider>
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );
    await user.click(screen.getByRole("button", { name: /git clone/i }));
    if (protocol === "HTTP") {
      await user.click(screen.getByRole("tab", { name: "HTTP" }));
    }
    const name = `Copy ${protocol} clone URL`;
    const button = screen.getByRole("button", { name });
    await user.click(button);

    expect(writeText).toHaveBeenCalledWith(
      protocol === "SSH" ? ledgerUrls.sshUrl : ledgerUrls.httpUrl,
    );
    expect(toast.success).toHaveBeenCalledExactlyOnceWith(
      "Copied to clipboard",
    );
    expect(button).toHaveAccessibleName(name);
    expect(button.querySelector(".lucide-check")).toBeInTheDocument();
  },
);

describe("LedgerCloneUrlMenu download ZIP failures", () => {
  let openSpy: ReturnType<typeof vi.spyOn>;
  let consoleErrorSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    openSpy = vi.spyOn(window, "open").mockImplementation(() => null);
    consoleErrorSpy = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
  });

  afterEach(() => {
    openSpy.mockRestore();
    consoleErrorSpy.mockRestore();
  });

  it("surfaces a translated error when archive discovery rejects", async () => {
    const user = userEvent.setup();
    render(
      <MockedProvider
        mocks={[{ request: archiveRequest, error: new Error("boom") }]}
      >
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );

    const button = await openDownloadMenu(user);
    await user.click(button);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("Something went wrong. Please try again.");
    expect(openSpy).not.toHaveBeenCalled();
    // The failure must leave the action usable again.
    expect(button).not.toBeDisabled();
  });

  it("reports a successful response that carries no download URL", async () => {
    const user = userEvent.setup();
    render(
      <MockedProvider
        mocks={[
          {
            request: archiveRequest,
            result: {
              data: {
                getLedgerArchiveDownloadUrl: {
                  __typename: "LedgerArchiveDownloadUrlType",
                  downloadUrl: null,
                },
              },
            },
          },
        ]}
      >
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );

    const button = await openDownloadMenu(user);
    await user.click(button);

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not prepare the download. Please try again.",
    );
    expect(openSpy).not.toHaveBeenCalled();
  });

  it("clears the error and opens the archive on retry", async () => {
    const user = userEvent.setup();
    render(
      <MockedProvider
        mocks={[
          { request: archiveRequest, error: new Error("boom") },
          { request: archiveRequest, result: successResult },
        ]}
      >
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );

    const button = await openDownloadMenu(user);
    await user.click(button);
    await screen.findByRole("alert");

    await user.click(button);

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        "https://example.com/archive.zip",
        "_blank",
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("alert")).toBeNull();
    });
  });

  it("opens the archive without an error message on the happy path", async () => {
    const user = userEvent.setup();
    render(
      <MockedProvider
        mocks={[{ request: archiveRequest, result: successResult }]}
      >
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );

    const button = await openDownloadMenu(user);
    await user.click(button);

    await waitFor(() => {
      expect(openSpy).toHaveBeenCalledWith(
        "https://example.com/archive.zip",
        "_blank",
      );
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("LedgerCloneUrlMenu clone addresses", () => {
  afterEach(() => {
    ledgerUrls.sshUrl = "git@example.com:alice/books.git";
    viewer.authStatus = "signed-in";
    viewer.signUpOpen = true;
  });

  it.each([true, false])(
    "offers guests an archive and a sign-in path when sign-up is %s",
    async (signUpOpen) => {
      viewer.authStatus = "signed-out";
      viewer.signUpOpen = signUpOpen;
      const user = userEvent.setup();
      render(
        <MockedProvider mocks={[]}>
          <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
        </MockedProvider>,
      );
      expect(await openDownloadMenu(user)).toBeEnabled();

      const signIn = screen.getByRole("link", {
        name: "Sign in to clone with Git",
      });
      const signInUrl = new URL(
        signIn.getAttribute("href")!,
        window.location.origin,
      );
      expect(signInUrl.pathname).toBe("/auth/login");
      expect(signInUrl.searchParams.get("next")).toBe(viewer.next);
      const signUp = screen.queryByRole("link", { name: "Sign Up" });
      if (signUpOpen) {
        const signUpUrl = new URL(
          signUp!.getAttribute("href")!,
          window.location.origin,
        );
        expect(signUpUrl.pathname).toBe("/auth/sign-up");
        expect(signUpUrl.searchParams.get("next")).toBe(viewer.next);
      } else {
        expect(signUp).not.toBeInTheDocument();
      }
      expect(screen.queryByRole("tab")).not.toBeInTheDocument();
      expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    },
  );

  it("opens on the SSH address when the deployment serves one", async () => {
    const user = userEvent.setup();
    render(
      <MockedProvider mocks={[]}>
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );
    await user.click(screen.getByRole("button", { name: /git clone/i }));

    expect(await screen.findByRole("tab", { name: "SSH" })).toBeTruthy();
    expect(
      screen.getByDisplayValue("git@example.com:alice/books.git"),
    ).toBeTruthy();
    expect(screen.getByText(/manage ssh keys/i)).toBeTruthy();
  });

  it("offers only the HTTP address when the deployment serves no Git over SSH", async () => {
    ledgerUrls.sshUrl = null;
    const user = userEvent.setup();
    render(
      <MockedProvider mocks={[]}>
        <LedgerCloneUrlMenu ledgerId={LEDGER_ID} />
      </MockedProvider>,
    );
    await user.click(screen.getByRole("button", { name: /git clone/i }));

    expect(await screen.findByRole("tab", { name: "HTTP" })).toBeTruthy();
    expect(screen.queryByRole("tab", { name: "SSH" })).toBeNull();
    expect(
      screen.getByDisplayValue("https://example.com/git/alice/books.git"),
    ).toBeTruthy();
    expect(screen.queryByText(/manage ssh keys/i)).toBeNull();
  });
});
