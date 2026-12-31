import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AuthPage from "..";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  hardNavigate: vi.fn(),
  signIn: vi.fn(),
  isAuthenticated: false,
  ledgers: [] as { id: string }[],
  search: {} as { oneTimeToken?: string; next?: string },
}));

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: (...args: unknown[]) => mocks.hardNavigate(...args),
}));

vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
  Navigate: () => null,
}));

vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({
    query: () => Promise.resolve({ data: { listLedgers: mocks.ledgers } }),
  }),
  useMutation: () => [mocks.signIn],
}));

vi.mock("@/common/hooks/use-is-authenticated", () => ({
  useIsAuthenticated: () => mocks.isAuthenticated,
}));

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/common/components/seo/page-seo", () => ({
  PageSEO: () => null,
}));

/** Runs the page in an older mobile app's web view; returns what the app hears. */
const openInMobileApp = () => {
  const postMessage = vi.fn();
  window.ReactNativeWebView = { postMessage };
  return postMessage;
};

// Each way out replaces the callback's history entry, so Back never returns
// to a one-time link.
describe("AuthPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.isAuthenticated = false;
    mocks.ledgers = [];
    mocks.signIn.mockResolvedValue({
      data: { signInWithOneTimeToken: { token: "t", expireAt: "x" } },
    });
  });

  afterEach(() => {
    delete window.ReactNativeWebView;
  });

  it.each([
    {
      next: "/settings?tab=keys",
      search: { next: "/settings?tab=keys" },
    },
    { next: "https://elsewhere.example/", search: { next: undefined } },
    { next: undefined, search: { next: undefined } },
  ])(
    "sends a signed-out browser to sign-in with next $next",
    async ({ next, search }) => {
      mocks.search = { oneTimeToken: "once", next };
      render(<AuthPage />);
      await waitFor(() =>
        expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
          to: "/auth/login",
          search,
          replace: true,
        }),
      );
      expect(mocks.signIn).not.toHaveBeenCalled();
      expect(mocks.hardNavigate).not.toHaveBeenCalled();
    },
  );

  it("continues to next with its query in a signed-in browser", async () => {
    mocks.isAuthenticated = true;
    mocks.search = {
      oneTimeToken: "once",
      next: "/oauth/consent?interaction=x",
    };
    render(<AuthPage />);
    await waitFor(() =>
      expect(mocks.hardNavigate).toHaveBeenCalledExactlyOnceWith(
        "/oauth/consent?interaction=x",
        { replace: true },
      ),
    );
    expect(mocks.signIn).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("signs in inside the mobile app, tells it, and continues to next", async () => {
    const postMessage = openInMobileApp();
    mocks.search = {
      oneTimeToken: "once",
      next: "/ledger/open_ledger/example/files/content",
    };
    render(<AuthPage />);
    await waitFor(() =>
      expect(mocks.hardNavigate).toHaveBeenCalledExactlyOnceWith(
        "/ledger/open_ledger/example/files/content",
        { replace: true },
      ),
    );
    expect(mocks.signIn).toHaveBeenCalledExactlyOnceWith({
      variables: { token: "once" },
    });
    expect(postMessage).toHaveBeenCalledExactlyOnceWith(
      JSON.stringify({ authToken: "t" }),
    );
    expect(mocks.navigate).not.toHaveBeenCalled();
  });

  it("goes to the first ledger's files without next", async () => {
    openInMobileApp();
    mocks.ledgers = [{ id: "open_ledger/example" }];
    mocks.search = { oneTimeToken: "once" };
    render(<AuthPage />);
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
        to: "/ledger/open_ledger/example/files/content",
        replace: true,
      }),
    );
    expect(mocks.hardNavigate).not.toHaveBeenCalled();
  });

  it("goes to the welcome page without next or a ledger", async () => {
    openInMobileApp();
    mocks.search = { oneTimeToken: "once" };
    render(<AuthPage />);
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
        to: "/auth/welcome",
        replace: true,
      }),
    );
    expect(mocks.hardNavigate).not.toHaveBeenCalled();
  });

  it("goes to sign-in when the link is refused", async () => {
    openInMobileApp();
    mocks.signIn.mockRejectedValue(new Error("refused"));
    mocks.search = { oneTimeToken: "once", next: "/settings" };
    render(<AuthPage />);
    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
        to: "/auth/login",
        replace: true,
      }),
    );
    expect(mocks.hardNavigate).not.toHaveBeenCalled();
  });
});
