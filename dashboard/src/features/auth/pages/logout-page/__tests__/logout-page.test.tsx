import {
  RouterContextProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type HistoryState,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stubLocalStorage } from "@/test/stub-local-storage";
import LogoutPage from "../index";

const { mockClearUserId, mockLogout, mockRedirectToLogin } = vi.hoisted(() => ({
  mockClearUserId: vi.fn(),
  mockLogout: vi.fn(),
  mockRedirectToLogin: vi.fn(),
}));

vi.mock("@apollo/client/react", () => ({
  useMutation: () => [mockLogout],
}));

vi.mock("@/common/analytics", () => ({
  clearUserId: mockClearUserId,
}));

vi.mock("@/common/components/seo/page-seo", () => ({
  PageSEO: () => null,
}));

vi.mock("@/common/lib/auth/redirect-to-login", () => ({
  redirectToLogin: mockRedirectToLogin,
}));

const fromLogoutButton: HistoryState = { signOut: true };

/** The page as the real router shows it, reached with this history state. */
async function logoutPage(state: HistoryState = {}, email = "ada@example.com") {
  const root = createRootRoute({
    beforeLoad: () => ({ userProfile: email ? { email } : null }),
  });
  const history = createMemoryHistory({ initialEntries: ["/settings"] });
  history.push("/auth/logout", state);
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: "/auth/logout" }),
    ]),
    history,
    isServer: false,
  });
  await router.load();
  return (
    <RouterContextProvider router={router}>
      <LogoutPage />
    </RouterContextProvider>
  );
}

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

describe("LogoutPage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.clearAllMocks();
    mockLogout.mockResolvedValue({ data: { logout: { success: true } } });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("replaces the document after logout without resetting active queries", async () => {
    render(await logoutPage(fromLogoutButton));

    expect(screen.getByText("Logging Out")).toBeInTheDocument();

    await advance(800);

    expect(mockLogout).toHaveBeenCalledOnce();
    expect(mockClearUserId).toHaveBeenCalledOnce();
    expect(screen.getByText("Success")).toBeInTheDocument();
    expect(mockRedirectToLogin).not.toHaveBeenCalled();

    await advance(600);

    expect(mockRedirectToLogin).toHaveBeenCalledOnce();
  });

  it("still replaces the document when the backend logout request fails", async () => {
    const error = new Error("network unavailable");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mockLogout.mockRejectedValue(error);

    render(await logoutPage(fromLogoutButton));

    await advance(1400);

    expect(warn).toHaveBeenCalledWith("Backend logout request failed:", error);
    expect(mockClearUserId).toHaveBeenCalledOnce();
    expect(mockRedirectToLogin).toHaveBeenCalledOnce();

    warn.mockRestore();
  });
  // w5/1130: sign-out leaves no BQL query text behind for the next visitor.
  it("removes every stored BQL query history before replacing the document", async () => {
    const store = stubLocalStorage({
      "beancount-query-history.alice-id": JSON.stringify([
        "SELECT 'qa-alice' AS probe",
      ]),
      "beancount-query-history.expired-bob-id": JSON.stringify([
        "SELECT 'qa-bob' AS probe",
      ]),
      "beancount-query-history:signed-out": JSON.stringify([
        "SELECT 'qa-visitor' AS probe",
      ]),
      "beancount-query-history": JSON.stringify([
        "SELECT 'qa-legacy' AS probe",
      ]),
      "beancount-theme": "dark",
    });

    render(await logoutPage(fromLogoutButton));
    await advance(1400);

    expect(mockRedirectToLogin).toHaveBeenCalledOnce();
    expect([...store.keys()]).toEqual(["beancount-theme"]);
  });

  it("keeps preferences, view choices and once-only markers", async () => {
    const kept = {
      "vite-ui-theme": "dark",
      i18nextLng: "de",
      "journal.ada/books.showMetadata": "true",
      "accountJournal.ada/books.Assets:Cash.showMetadata": "true",
      "ledger.ada/books.overview.layout.v1": "[]",
      "beancount.purchase.in_1": "1",
      "beancount.celebrated.in_1": "1",
    };
    const store = stubLocalStorage({
      ...kept,
      "beancount-query-history.ada-id": JSON.stringify(["SELECT 1"]),
    });
    const cookies = [
      "beancount.overviewLayout.ada%2Fbooks=compact",
      "beancount.reportConversion.ada%2Fbooks=EUR",
    ];
    for (const cookie of cookies) document.cookie = `${cookie}; path=/`;
    // Billing stays hidden in a tab the mobile app opened.
    sessionStorage.setItem("beancount.appSession", "1");

    try {
      render(await logoutPage(fromLogoutButton));
      await advance(1400);

      expect(mockRedirectToLogin).toHaveBeenCalledOnce();
      expect(Object.fromEntries(store)).toEqual(kept);
      expect(document.cookie.split("; ")).toEqual(
        expect.arrayContaining(cookies),
      );
      expect(sessionStorage.getItem("beancount.appSession")).toBe("1");
    } finally {
      sessionStorage.clear();
      for (const cookie of cookies) {
        document.cookie = `${cookie}; path=/; max-age=0`;
      }
    }
  });

  it("asks a visitor no Log out button sent, and signs out once however often they press", async () => {
    const store = stubLocalStorage({
      "beancount-query-history.ada-id": JSON.stringify(["SELECT 1"]),
    });

    render(await logoutPage());
    await advance(5000);

    expect(
      screen.getByRole("heading", { name: "Signed in as ada@example.com" }),
    ).toBeInTheDocument();
    expect(screen.queryByText("Logging Out")).not.toBeInTheDocument();
    expect(mockLogout).not.toHaveBeenCalled();
    expect(mockClearUserId).not.toHaveBeenCalled();
    expect(mockRedirectToLogin).not.toHaveBeenCalled();
    expect(store.size).toBe(1);

    const button = screen.getByRole("button", { name: "Logout" });
    act(() => {
      button.click();
      button.click();
    });
    expect(screen.getByText("Logging Out")).toBeInTheDocument();
    expect(button).not.toBeInTheDocument();
    await advance(1400);

    expect(mockLogout).toHaveBeenCalledOnce();
    expect(mockClearUserId).toHaveBeenCalledOnce();
    expect(mockRedirectToLogin).toHaveBeenCalledOnce();
    expect(store.size).toBe(0);
  });

  it("offers the button when the profile is unknown", async () => {
    render(await logoutPage({}, ""));

    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Logout" }));
    await advance(1400);

    expect(mockLogout).toHaveBeenCalledOnce();
  });

  // History state survives a reload, and the server that renders the reloaded
  // page cannot see it.
  it.each([
    ["signs out", fromLogoutButton, 1],
    ["still asks", {}, 0],
  ])(
    "%s after a reload without a hydration mismatch",
    async (_, state, calls) => {
      const container = document.createElement("div");
      container.innerHTML = renderToString(await logoutPage());
      document.body.appendChild(container);
      expect(screen.getByRole("button", { name: "Logout" })).toBeDisabled();

      const onRecoverableError = vi.fn();
      render(await logoutPage(state), {
        container,
        hydrate: true,
        onRecoverableError,
      });
      expect(screen.queryAllByRole("button", { name: "Logout" })).toHaveLength(
        1 - calls,
      );
      await advance(1400);

      expect(onRecoverableError).not.toHaveBeenCalled();
      expect(mockLogout).toHaveBeenCalledTimes(calls);
    },
  );
});
