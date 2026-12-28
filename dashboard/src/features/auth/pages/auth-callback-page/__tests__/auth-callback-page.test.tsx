import { render, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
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

vi.mock(
  "@/common/providers/react-native-bridge-provider/legacy-auth-bridge",
  () => ({ postLegacyMobileAuthToken: vi.fn() }),
);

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

  it.each([
    { browser: "signed out", isAuthenticated: false, signIns: 1 },
    { browser: "already signed in", isAuthenticated: true, signIns: 0 },
  ])(
    "continues to next with its query when $browser",
    async ({ isAuthenticated, signIns }) => {
      mocks.isAuthenticated = isAuthenticated;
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
      expect(mocks.signIn).toHaveBeenCalledTimes(signIns);
      expect(mocks.navigate).not.toHaveBeenCalled();
    },
  );

  it("goes to the first ledger's files without next", async () => {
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
