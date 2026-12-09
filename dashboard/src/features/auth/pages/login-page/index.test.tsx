import { act, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from ".";

const mocks = vi.hoisted(() => ({
  getDefaultLedger: vi.fn(),
  navigate: vi.fn(),
  hardNavigate: vi.fn(),
  loginForm: vi.fn(),
  onSuccess: null as null | ((token: { accessToken: string }) => Promise<void>),
  search: {} as { next?: string; reason?: string },
}));

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: (...args: unknown[]) => mocks.hardNavigate(...args),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
  useLocation: () => ({
    href:
      window.location.pathname + window.location.search + window.location.hash,
  }),
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ query: vi.fn() }),
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/features/auth/hooks/use-login-form", () => ({
  useLoginForm: ({
    onSuccess,
  }: {
    onSuccess: (token: { accessToken: string }) => Promise<void>;
  }) => {
    mocks.onSuccess = onSuccess;
    return { onSubmit: vi.fn(), isLoading: false, serverError: "" };
  },
}));

vi.mock("@/common/lib/utils/ledger-utils", () => ({
  getUserDefaultLedger: (...args: unknown[]) => mocks.getDefaultLedger(...args),
}));

vi.mock("@/features/auth/components/login-form", () => ({
  LoginForm: (props: unknown) => {
    mocks.loginForm(props);
    return <input type="password" aria-label="Password" />;
  },
}));

vi.mock("@/common/components/seo/page-seo", () => ({
  PageSEO: () => null,
}));

vi.mock("@/common/hooks/use-deployment-info", () => ({
  useDeploymentInfo: () => ({
    __typename: "DeploymentInfoResponse",
    selfHost: false,
    signUpOpen: true,
  }),
}));

describe("LoginPage redirect continuation", () => {
  const initialUrl = window.location.href;

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.onSuccess = null;
    mocks.search = {};
    mocks.getDefaultLedger.mockResolvedValue(null);
    vi.spyOn(window, "postMessage").mockImplementation(() => undefined);
  });

  afterEach(() => window.history.replaceState(null, "", initialUrl));

  it("opens the exact login URL in a new tab from an embed", () => {
    const self = vi
      .spyOn(window, "self", "get")
      .mockReturnValue({} as typeof window);
    const next = "/ledger/open_ledger/example?lang=en#section";
    window.history.replaceState(
      null,
      "",
      `/auth/login?next=${encodeURIComponent(next)}&lang=en`,
    );
    mocks.search = { next };

    try {
      render(<LoginPage />);

      const link = screen.getByRole("link", {
        name: "auth.continueInNewTab",
      });
      expect(link).toHaveAttribute("href", window.location.href);
      expect(link).toHaveAttribute("target", "_blank");
      expect(link.getAttribute("rel")?.split(" ")).toContain("noopener");
      expect(screen.queryByLabelText("Password")).toBeNull();
    } finally {
      self.mockRestore();
    }
  });

  it("renders the password field in a first-party tab", () => {
    render(<LoginPage />);

    expect(screen.getByLabelText("Password")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "auth.continueInNewTab" }),
    ).toBeNull();
  });

  it("withholds the password field until it can determine the frame context", () => {
    const html = renderToString(<LoginPage />);
    expect(html).not.toContain('type="password"');
    expect(html).toContain("<noscript>");
  });

  it("restores the inherited file fragment to the continuation", async () => {
    const next = "/x/commit/abc?lang=de";
    const hash = "#diff-file-accounts%2Fmain.bean";
    mocks.search = { next, reason: "expired" };
    window.history.replaceState(
      null,
      "",
      `/auth/login?next=${encodeURIComponent(next)}&reason=expired${hash}`,
    );
    render(<LoginPage />);

    expect(mocks.loginForm).toHaveBeenLastCalledWith(
      expect.objectContaining({ returnTo: next + hash }),
    );
    expect(mocks.navigate).toHaveBeenCalledWith(
      expect.objectContaining({
        search: { next: next + hash, reason: "expired" },
        hash: "",
        replace: true,
      }),
    );
    await act(() => mocks.onSuccess?.({ accessToken: "auth-token" }));
    expect(mocks.hardNavigate).toHaveBeenCalledWith(next + hash);
  });

  it("keeps a fragment already specified in next", async () => {
    const next = "/x/commit/abc#diff-file-other.bean";
    mocks.search = { next };
    window.history.replaceState(
      null,
      "",
      `/auth/login?next=${encodeURIComponent(next)}#diff-file-main.bean`,
    );
    render(<LoginPage />);

    expect(mocks.navigate).not.toHaveBeenCalled();
    await act(() => mocks.onSuccess?.({ accessToken: "auth-token" }));
    expect(mocks.hardNavigate).toHaveBeenCalledWith(next);
  });

  it("returns to a relative next path with a document navigation", async () => {
    mocks.search = { next: "/pricing?billing=yearly" };
    render(<LoginPage />);

    await act(async () => {
      await mocks.onSuccess?.({ accessToken: "auth-token" });
    });

    // Cross-app targets (marketing /pricing) have no route in this router, so
    // the continuation must reload the document, never SPA-navigate.
    expect(mocks.hardNavigate).toHaveBeenCalledWith("/pricing?billing=yearly");
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("prefers the stated next destination over the default-ledger jump", async () => {
    mocks.search = { next: "/settings/general" };
    mocks.getDefaultLedger.mockResolvedValue({ id: "alice/book" });
    render(<LoginPage />);

    await act(async () => {
      await mocks.onSuccess?.({ accessToken: "auth-token" });
    });

    expect(mocks.hardNavigate).toHaveBeenCalledWith("/settings/general");
    expect(mocks.getDefaultLedger).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it.each([
    "https://evil.example/invite",
    "//evil.example/invite",
    "/\\evil.example/invite",
  ])("never reuses an unsafe next value (%s)", async (next) => {
    mocks.search = { next };
    window.history.replaceState(
      null,
      "",
      `/auth/login?next=${encodeURIComponent(next)}#diff-file-main.bean`,
    );
    render(<LoginPage />);

    await act(async () => {
      await mocks.onSuccess?.({ accessToken: "auth-token" });
    });

    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/auth/welcome" });
    expect(mocks.hardNavigate).not.toHaveBeenCalled();
  });
});
