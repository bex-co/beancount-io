import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { renderToString } from "react-dom/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "..";
import { SignInRecovery } from "@/features/auth/components/sign-in-recovery";
import { DeploymentInfoDocument } from "@/graphql/definitions";

const mocks = vi.hoisted(() => ({
  search: {} as { next?: string; recovery?: string },
  navigate: vi.fn(),
  hardNavigate: vi.fn(),
  getDefaultLedger: vi.fn(),
  postMobile: vi.fn(),
  track: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  useNavigate: () => mocks.navigate,
  useSearch: () => mocks.search,
  useLocation: () => ({
    pathname: "/auth/login/",
    search: mocks.search,
    href: window.location.href,
  }),
  Link: ({ to, children }: { to: string; children: ReactNode }) => (
    <a href={to}>{children}</a>
  ),
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: (...args: unknown[]) => mocks.hardNavigate(...args),
}));
vi.mock("@/common/lib/utils/ledger-utils", () => ({
  getUserDefaultLedger: (...args: unknown[]) => mocks.getDefaultLedger(...args),
}));
vi.mock(
  "@/common/providers/react-native-bridge-provider/legacy-auth-bridge",
  () => ({
    postLegacyMobileAuthToken: (...args: unknown[]) =>
      mocks.postMobile(...args),
  }),
);
vi.mock("@/common/analytics", () => ({
  track: (...args: unknown[]) => mocks.track(...args),
}));

const EMAIL = "synthetic-owner@example.com";
const PASSWORD = "synthetic-private-password";
const CODE = "123456";
const CHALLENGE = `rcv_${"a".repeat(64)}`;
const clients: ApolloClient[] = [];

function network({ keepsSession = true, selfHost = false } = {}) {
  type Pending = {
    name: string;
    variables: Record<string, unknown>;
    succeed: (data: Record<string, unknown>) => void;
    refuse: (code: string, retryAfter?: number) => void;
    lose: () => void;
  };
  const pending: Pending[] = [];
  let identityChecks = 0;
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          // The page asks the deployment who it is for before anything else;
          // answered at once so the flows under test see only their own requests.
          if (operation.operationName === "DeploymentInfo") {
            observer.next({
              data: {
                deploymentInfo: {
                  __typename: "DeploymentInfoResponse",
                  selfHost,
                  signUpOpen: true,
                  oidcProviderName: null,
                },
              },
            });
            observer.complete();
            return;
          }
          // The check that a sign-in's session cookie stuck, answered as the
          // browser's cookie jar would have it.
          if (operation.operationName === "GetCurrentUser") {
            identityChecks += 1;
            observer.next({
              data: { userProfile: keepsSession ? PROFILE : null },
            });
            observer.complete();
            return;
          }
          pending.push({
            name: operation.operationName,
            variables: operation.variables,
            succeed(data) {
              observer.next({ data });
              observer.complete();
            },
            refuse(code, retryAfter) {
              observer.next({
                errors: [
                  {
                    message: "synthetic private provider detail",
                    extensions: { code, retryAfter },
                  },
                ],
              });
              observer.complete();
            },
            lose: () => observer.error(new TypeError("Failed to fetch")),
          });
        }),
    ),
  });
  clients.push(client);
  return {
    pending,
    identityChecks: () => identityChecks,
    client,
    page: () => (
      <ApolloProvider client={client}>
        <LoginPage />
      </ApolloProvider>
    ),
    recovery: (
      props: Partial<React.ComponentProps<typeof SignInRecovery>> = {},
    ) => (
      <ApolloProvider client={client}>
        <SignInRecovery onSuccess={vi.fn()} onBack={vi.fn()} {...props} />
      </ApolloProvider>
    ),
  };
}

async function credentials(code = CODE) {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Email address"), EMAIL);
  await user.type(screen.getByLabelText("Password", { exact: true }), PASSWORD);
  const input = screen.queryByLabelText("Six-digit verification code");
  if (input) await user.type(input, code);
  return user;
}

it("marks the recovery email field as the sign-in credential", () => {
  const api = network();
  render(api.recovery());

  const email = screen.getByLabelText("Email address");
  expect(email).toHaveAttribute("type", "email");
  expect(email).toHaveAttribute("autocomplete", "username");
});

const PROFILE = {
  __typename: "UserProfileResponse",
  id: "synthetic-id",
  locale: "en",
  defaultCurrency: "USD",
  lastName: "Owner",
  firstName: "Synthetic",
  emailReportStatus: "DISABLED",
  email: EMAIL,
  username: "synthetic_owner",
  tier: "FREE",
  hasEverSubscribed: false,
  limits: {
    __typename: "UserLimits",
    ledgersUsed: 0,
    ledgersMax: 1,
    collaboratorsPerLedgerMax: 0,
    maxDirectives: 1000,
  },
};

const session = {
  signInWithEmailCode: {
    token: "synthetic-session-token",
    expireAt: "2030-01-01T00:00:00.000Z",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  mocks.search = {};
  mocks.getDefaultLedger.mockResolvedValue(null);
  document.head.innerHTML = "";
  window.history.replaceState({}, "", "/auth/login/");
});
afterEach(() => {
  cleanup();
  for (const client of clients.splice(0)) client.stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the real login form and Apollo recovery mutations", () => {
  it.each(["button click", "button Enter", "password Enter"])(
    "reports a rejected password and keeps editing focus after %s",
    async (activation) => {
      const api = network();
      render(api.page());
      const user = await credentials();
      const password = screen.getByLabelText("Password", { exact: true });
      const submit = screen.getByRole("button", {
        name: "Sign In",
        exact: true,
      });
      if (activation === "button click") await user.click(submit);
      else {
        if (activation === "button Enter") act(() => submit.focus());
        await user.keyboard("{Enter}");
      }
      await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
      await act(async () => api.pending[0].refuse("BAD_USER_INPUT"));
      expect
        .soft(await screen.findByRole("alert"))
        .toHaveTextContent("The email or password is incorrect.");
      expect(password).toHaveFocus();
      expect(password).toHaveValue(PASSWORD);
      expect(password).toHaveAccessibleDescription(
        "The email or password is incorrect.",
      );
      expect(password).not.toHaveAttribute("aria-invalid");
      expect(api.pending).toHaveLength(1);
    },
  );

  it("keeps focus where the reader moved it while signing in", async () => {
    const api = network();
    render(api.page());
    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Sign In", exact: true }),
    );
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    const email = screen.getByLabelText("Email address");
    await user.click(email);
    await act(async () => api.pending[0].refuse("BAD_USER_INPUT"));
    expect(email).toHaveFocus();
  });

  it("keeps a refusal from opening the default ledger distinct from rejected credentials", async () => {
    mocks.getDefaultLedger.mockRejectedValueOnce(
      new CombinedGraphQLErrors({
        errors: [
          {
            message: "synthetic ledger refusal",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      }),
    );
    const api = network();
    render(api.page());
    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Sign In", exact: true }),
    );
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    await act(async () =>
      api.pending[0].succeed({ signIn: session.signInWithEmailCode }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Some of the information provided is invalid",
    );
  });

  it.each([false, true])(
    "renders private metadata only for a mailed recovery link (recovery=%s)",
    (privateRecovery) => {
      mocks.search = {
        next: "/ledger/owner/book#latest",
        ...(privateRecovery ? { recovery: CHALLENGE } : {}),
      };
      window.history.replaceState(
        {},
        "",
        privateRecovery
          ? `/auth/login/?recovery=${CHALLENGE}`
          : "/auth/login/?next=%2Fledger%2Fowner%2Fbook%23latest",
      );
      const api = network();
      const ssr = new DOMParser().parseFromString(
        renderToString(api.page()),
        "text/html",
      );
      render(api.page());
      for (const head of [ssr.head, document.head]) {
        expect(head.querySelector("title")?.textContent).toBe(
          "Sign In to Beancount — Free Plain-Text Accounting",
        );
        expect(
          head
            .querySelector('meta[name="description"]')
            ?.getAttribute("content"),
        ).toBeTruthy();
        expect(head.innerHTML).not.toContain(CHALLENGE);
        if (privateRecovery) {
          expect(
            head.querySelector('meta[name="robots"]')?.getAttribute("content"),
          ).toBe("noindex, follow");
          expect(head.querySelector('link[rel="canonical"]')).toBeNull();
          expect(head.querySelector('link[rel="alternate"]')).toBeNull();
        } else {
          expect(head.querySelector('meta[name="robots"]')).toBeNull();
          expect(
            head.querySelector('link[rel="canonical"]')?.getAttribute("href"),
          ).toBe("https://beancount.io/auth/login/");
          expect(head.querySelector('link[rel="alternate"]')).not.toBeNull();
        }
      }
      expect(api.pending).toHaveLength(0);
    },
  );

  it("returns to the inherited file fragment after the password sign-in completes", async () => {
    const path = "/ledger/owner/book/commit/abc";
    const hash = "#diff-file-accounts%2Fmain.bean";
    mocks.search = { next: path };
    window.history.replaceState(
      null,
      "",
      `/auth/login/?next=${encodeURIComponent(path)}${hash}`,
    );
    const api = network();
    render(api.page());

    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Sign In", exact: true }),
    );
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    await act(async () =>
      api.pending[0].succeed({ signIn: session.signInWithEmailCode }),
    );
    expect(mocks.hardNavigate).toHaveBeenCalledExactlyOnceWith(path + hash);
  });

  it("offers recovery after throttling and sends exactly one request with the inherited continuation", async () => {
    const path = "/ledger/owner/book?view=journal";
    const next = `${path}#latest`;
    mocks.search = { next: path };
    window.history.replaceState(
      null,
      "",
      `/auth/login/?next=${encodeURIComponent(path)}#latest`,
    );
    const api = network();
    const view = render(api.page());
    expect(api.pending).toHaveLength(0);
    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Sign In", exact: true }),
    );
    await waitFor(() => expect(api.pending).toHaveLength(1));
    await act(async () => api.pending[0].refuse("RATE_LIMITED", 900));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Too many sign-in attempts",
    );
    await user.click(
      screen.getByRole("button", { name: "Verify email to sign in" }),
    );
    expect(api.pending).toHaveLength(1);
    view.rerender(api.page());
    expect(api.pending).toHaveLength(1);
    expect(screen.getByLabelText("Email address")).toHaveValue(EMAIL);
    await user.dblClick(
      screen.getByRole("button", { name: "Send recovery email" }),
    );
    await waitFor(() => expect(api.pending).toHaveLength(2));
    expect(api.pending[1]).toMatchObject({
      name: "RequestSignInRecovery",
      variables: { email: EMAIL, returnTo: next },
    });
    await act(async () =>
      api.pending[1].succeed({ requestSignInRecovery: { success: true } }),
    );
    expect(
      await screen.findByText(/If this address has an account/),
    ).toHaveAttribute("role", "status");
    expect(
      screen.getByRole("button", { name: "Send another recovery email" }),
    ).toBeDisabled();
    expect(
      screen.queryByLabelText("Six-digit verification code"),
    ).not.toBeInTheDocument();
    expect(mocks.postMobile).not.toHaveBeenCalled();
    expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ search: { next }, replace: true }),
    );
    expect(mocks.hardNavigate).not.toHaveBeenCalled();
  });

  it("opens the mailed proof without sending mail and associates six-digit validation with its field", async () => {
    mocks.search = { recovery: CHALLENGE };
    const api = network();
    const view = render(api.page());
    view.rerender(api.page());
    expect(api.pending).toHaveLength(0);
    const user = await credentials("12345");
    const code = screen.getByLabelText("Six-digit verification code");
    expect(code).toHaveAttribute("autocomplete", "one-time-code");
    await user.click(
      screen.getByRole("button", { name: "Verify and sign in" }),
    );
    expect(
      await screen.findByText(
        "Enter the six-digit code from your recovery email.",
      ),
    ).toHaveAttribute("role", "alert");
    expect(code).toHaveAttribute("aria-invalid", "true");
    const describedBy = code.getAttribute("aria-describedby")!.split(" ");
    expect(
      describedBy.some((id) =>
        document.getElementById(id)?.textContent?.includes("six-digit code"),
      ),
    ).toBe(true);
    expect(api.pending).toHaveLength(0);
    expect(mocks.postMobile).not.toHaveBeenCalled();
  });

  it.each(["next", "default ledger", "unsafe next"] as const)(
    "uses the existing success flow for recovery (%s)",
    async (destination) => {
      const next = "/ledger/owner/book?view=journal#latest";
      mocks.search = {
        recovery: CHALLENGE,
        ...(destination === "next"
          ? { next }
          : destination === "unsafe next"
            ? { next: "https://evil.example/login" }
            : {}),
      };
      if (destination === "default ledger")
        mocks.getDefaultLedger.mockResolvedValue({ id: "owner/book" });
      const sessionStorageWrite = vi.spyOn(Storage.prototype, "setItem");
      const api = network();
      render(api.page());
      const user = await credentials();
      await user.click(
        screen.getByRole("button", { name: "Verify and sign in" }),
      );
      await waitFor(() => expect(api.pending).toHaveLength(1));
      expect(api.pending[0]).toMatchObject({
        name: "SignInWithEmailCode",
        variables: {
          email: EMAIL,
          password: PASSWORD,
          code: CODE,
          challengeId: CHALLENGE,
        },
      });
      await act(async () => api.pending[0].succeed(session));
      expect(mocks.postMobile).toHaveBeenCalledExactlyOnceWith(
        "synthetic-session-token",
        "password",
      );
      if (destination === "next") {
        expect(mocks.hardNavigate).toHaveBeenCalledExactlyOnceWith(next);
        expect(mocks.getDefaultLedger).not.toHaveBeenCalled();
      } else {
        expect(mocks.hardNavigate).not.toHaveBeenCalled();
        expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
          to:
            destination === "default ledger"
              ? "/ledger/owner/book"
              : "/auth/welcome",
        });
      }
      expect(localStorage.setItem).not.toHaveBeenCalled();
      expect(sessionStorageWrite).not.toHaveBeenCalled();
      for (const secret of [EMAIL, PASSWORD, CODE, "synthetic-session-token"])
        expect(window.location.href).not.toContain(secret);
    },
  );

  it("does not duplicate a proof when two native submit events arrive before validation settles", async () => {
    const api = network();
    render(api.recovery({ challengeId: CHALLENGE }));
    await credentials();
    const form = screen
      .getByRole("button", { name: "Verify and sign in" })
      .closest("form")!;
    await act(async () => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(api.pending).toHaveLength(1);
    await act(async () => api.pending[0].succeed(session));
    expect(api.pending).toHaveLength(1);
  });

  it("shows one generic refusal for wrong or expired proofs and keeps raw server prose private", async () => {
    const api = network();
    render(api.recovery({ challengeId: CHALLENGE }));
    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Verify and sign in" }),
    );
    await waitFor(() => expect(api.pending).toHaveLength(1));
    await act(async () => api.pending[0].refuse("BAD_USER_INPUT"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The email, code or password is incorrect, or the code has expired.",
    );
    expect(document.body).not.toHaveTextContent(
      "synthetic private provider detail",
    );
    expect(mocks.postMobile).not.toHaveBeenCalled();
  });

  it("keeps cooldown and retry-at states bounded and cleans their timers on unmount", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T12:00:00Z"));
    const api = network();
    const view = render(api.recovery({ initialEmail: EMAIL }));
    const send = screen.getByRole("button", { name: "Send recovery email" });
    await act(async () => {
      fireEvent.click(send);
    });
    expect(api.pending).toHaveLength(1);
    await act(async () =>
      api.pending[0].succeed({ requestSignInRecovery: { success: true } }),
    );
    expect(
      screen.getByRole("button", { name: "Send another recovery email" }),
    ).toBeDisabled();
    expect(screen.getByText(/Try again at/)).toHaveTextContent(
      new Intl.DateTimeFormat("en", {
        hour: "numeric",
        minute: "2-digit",
        second: "2-digit",
      }).format(Date.now() + 60_000),
    );
    await act(async () => {
      vi.advanceTimersByTime(59_999);
    });
    expect(
      screen.getByRole("button", { name: "Send another recovery email" }),
    ).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    const resend = screen.getByRole("button", {
      name: "Send another recovery email",
    });
    expect(resend).toBeEnabled();
    expect(api.pending).toHaveLength(1);
    await act(async () => {
      fireEvent.click(resend);
    });
    expect(api.pending).toHaveLength(2);
    await act(async () => api.pending[1].refuse("SERVICE_UNAVAILABLE", 5));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Sign-in is temporarily unavailable.",
    );
    expect(
      screen.getByRole("button", { name: "Send another recovery email" }),
    ).toBeDisabled();
    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(
      screen.getByRole("button", { name: "Send another recovery email" }),
    ).toBeEnabled();
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "Send another recovery email" }),
      );
    });
    await act(async () =>
      api.pending[2].succeed({ requestSignInRecovery: { success: true } }),
    );
    view.unmount();
    api.client.stop();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([undefined, CHALLENGE])(
    "keeps credential submissions in POST and disabled before hydration (challenge=%s)",
    (challengeId) => {
      const api = network();
      const html = renderToString(api.recovery({ challengeId }));
      const root = document.createElement("div");
      root.innerHTML = html;
      const form = root.querySelector("form")!;
      expect(form).toHaveAttribute("method", "post");
      expect(form.querySelector('button[type="submit"]')).toBeDisabled();
      expect(html).toContain("<noscript>");
      if (challengeId) {
        expect(form.querySelector('input[type="password"]')).not.toBeNull();
        expect(
          form.querySelector('input[autocomplete="one-time-code"]'),
        ).not.toBeNull();
      }
      expect(api.pending).toHaveLength(0);
    },
  );
});

// The API's check of a path is stricter than the dashboard's, and a shared
// Query link can be longer than it takes (w31-routine/750).
describe("a recovery mail asked for with a way back", () => {
  const LONG = `/ledger/owner/book/query?q=${"a".repeat(2048)}`;
  const PAGE = "/ledger/owner/book?view=journal";
  const NO_MAIL = "Could not request a recovery email. Please try again.";

  /** Asks for the mail on the page that a throttled sign-in leads to. */
  async function askForMail(next?: string) {
    mocks.search = { next };
    const api = network();
    render(api.page());
    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Sign In", exact: true }),
    );
    await waitFor(() => expect(api.pending).toHaveLength(1));
    await act(async () => api.pending[0].refuse("RATE_LIMITED", 900));
    await user.click(
      screen.getByRole("button", { name: "Verify email to sign in" }),
    );
    await user.click(
      screen.getByRole("button", { name: "Send recovery email" }),
    );
    await waitFor(() => expect(api.pending).toHaveLength(2));
    return api;
  }

  it.each([
    ["more than 2048 characters", LONG],
    ["an encoded backslash", "/ledger/owner/book/file/a%5Cb.bean"],
  ])(
    "is asked for once more without it when the API refuses %s",
    async (_label, next) => {
      const api = await askForMail(next);
      expect(api.pending[1].variables).toEqual({
        email: EMAIL,
        returnTo: next,
      });
      await act(async () => api.pending[1].refuse("BAD_USER_INPUT"));
      await waitFor(() => expect(api.pending).toHaveLength(3));
      expect(api.pending[2].name).toBe("RequestSignInRecovery");
      expect(api.pending[2].variables).toEqual({ email: EMAIL });
      expect(screen.queryByRole("alert")).toBeNull();

      // Still one request at a time.
      fireEvent.submit(screen.getByLabelText("Email address").closest("form")!);
      await act(async () =>
        api.pending[2].succeed({ requestSignInRecovery: { success: true } }),
      );
      expect(
        await screen.findByText(/If this address has an account/),
      ).toHaveAttribute("role", "status");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        screen.getByRole("button", { name: "Send another recovery email" }),
      ).toBeDisabled();
      expect(api.pending).toHaveLength(3);
    },
  );

  it.each([
    ["too many requests", PAGE, "RATE_LIMITED", NO_MAIL],
    [
      "an outage",
      PAGE,
      "SERVICE_UNAVAILABLE",
      "Sign-in is temporarily unavailable.",
    ],
    ["a server error", PAGE, "INTERNAL_SERVER_ERROR", NO_MAIL],
    ["a lost connection", PAGE, undefined, NO_MAIL],
    ["a refusal when there is no path", undefined, "BAD_USER_INPUT", NO_MAIL],
  ])(
    "is asked for once after %s, which keeps its message",
    async (_label, next, code, message) => {
      const api = await askForMail(next);
      await act(async () => {
        if (code) api.pending[1].refuse(code);
        else api.pending[1].lose();
      });
      expect(await screen.findByRole("alert")).toHaveTextContent(message);
      expect(screen.queryByText(/If this address has an account/)).toBeNull();
      expect(api.pending).toHaveLength(2);
    },
  );

  it("says so when the second request is over the limit, and asks no third time", async () => {
    const api = await askForMail(LONG);
    await act(async () => api.pending[1].refuse("BAD_USER_INPUT"));
    await waitFor(() => expect(api.pending).toHaveLength(3));
    await act(async () => api.pending[2].refuse("RATE_LIMITED", 30));
    expect(await screen.findByRole("alert")).toHaveTextContent(NO_MAIL);
    expect(screen.getByText(/Try again at/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Send recovery email" }),
    ).toBeDisabled();
    expect(api.pending).toHaveLength(3);
  });
});

describe("a sign-in the browser or the server cannot let through", () => {
  const signIn = async () => {
    const user = await credentials();
    await user.click(
      screen.getByRole("button", { name: "Sign In", exact: true }),
    );
    return user;
  };

  function expectFormKept() {
    expect(screen.getByLabelText("Email address")).toHaveValue(EMAIL);
    const password = screen.getByLabelText("Password", { exact: true });
    expect(password).toHaveValue(PASSWORD);
    expect(password).toHaveFocus();
  }

  // Chrome's own "block all site data" ignores every cookie write while
  // navigator.cookieEnabled still reads true (w5/1536).
  it("says the browser refuses cookies and sends no sign-in that cannot stick", async () => {
    vi.spyOn(Document.prototype, "cookie", "set").mockImplementation(
      () => undefined,
    );
    const api = network();
    render(api.page());
    await signIn();

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Your browser is blocking cookies for localhost, so you can't stay signed in. Allow cookies for this site in your browser settings, then sign in again.",
    );
    expect(api.pending).toHaveLength(0);
    expect(api.identityChecks()).toBe(0);
    expectFormKept();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("says the same when the session a sign-in set did not stick, instead of reloading", async () => {
    mocks.search = { next: "/ledger/owner/book" };
    const api = network({ keepsSession: false });
    render(api.page());
    await signIn();
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    await act(async () =>
      api.pending[0].succeed({ signIn: session.signInWithEmailCode }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your browser is blocking cookies for localhost",
    );
    expect(api.identityChecks()).toBe(1);
    expectFormKept();
    expect(mocks.hardNavigate).not.toHaveBeenCalled();
    expect(mocks.getDefaultLedger).not.toHaveBeenCalled();
    expect(mocks.postMobile).not.toHaveBeenCalled();
    expect(mocks.track).not.toHaveBeenCalled();
  });

  it("checks the session once and continues as before when it stuck", async () => {
    const api = network();
    render(api.page());
    await signIn();
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    await act(async () =>
      api.pending[0].succeed({ signIn: session.signInWithEmailCode }),
    );

    await waitFor(() =>
      expect(mocks.navigate).toHaveBeenCalledExactlyOnceWith({
        to: "/auth/welcome",
      }),
    );
    expect(api.identityChecks()).toBe(1);
    expect(mocks.track).toHaveBeenCalledExactlyOnceWith("login", {
      method: "password",
    });
  });

  // The server refuses a blocked account once its password is right, with a
  // FORBIDDEN whose own prose never reaches the page (w5/1604).
  it("tells a blocked account so, and where the managed service helps", async () => {
    const api = network();
    render(api.page());
    await signIn();
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    await act(async () => api.pending[0].refuse("FORBIDDEN"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "This account has been blocked. If you think this is a mistake, contact Beancount.io support.",
    );
    expect(alert).not.toHaveTextContent("permission");
    expect(alert).not.toHaveTextContent("synthetic private provider detail");
    expect(
      within(alert).getByRole("link", { name: "Contact support" }),
    ).toHaveAttribute("href", "https://beancount.io/tg");
    expectFormKept();
    expect(
      screen.getByLabelText("Password", { exact: true }),
    ).toHaveAccessibleDescription(/This account has been blocked/);
  });

  it("sends a blocked account on a self-hosted server to the person who runs it", async () => {
    const api = network({ selfHost: true });
    render(api.page());
    await waitFor(() =>
      expect(
        api.client.readQuery({ query: DeploymentInfoDocument })?.deploymentInfo
          .selfHost,
      ).toBe(true),
    );
    await signIn();
    await waitFor(() => expect(api.pending[0]?.name).toBe("SignIn"));
    await act(async () => api.pending[0].refuse("FORBIDDEN"));

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "This account has been blocked. If you think this is a mistake, contact the person who runs this server.",
    );
    expect(within(alert).queryByRole("link")).toBeNull();
    expectFormKept();
  });
});
