/**
 * An app or agent that asks a new user for access waits while they make their
 * first ledger on Welcome, and only that page's address says which request it
 * is. Once the session had ended, signing in there lost it
 * (w31-routine/733). The real routes, forms and session link run here; only
 * the network answers are scripted.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { createSessionLink } from "@/common/apollo/links/session-link";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { routeTree } from "@/routeTree.gen";
import { createLedgerServer, type LedgerServer } from "@/test/ledger-server";
import { stubLocalStorage } from "@/test/stub-local-storage";
import { matchesViewport } from "@/test/viewport-media";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.mock("@/common/root-route/shell-component", () => ({
  ShellComponent: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("@tanstack/react-devtools", () => ({ TanStackDevtools: () => null }));
vi.mock("@tanstack/react-router-devtools", () => ({
  TanStackRouterDevtoolsPanel: () => null,
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
  reloadPage: vi.fn(),
}));

const WELCOME = "/auth/welcome?oauthUid=uid-1&oauthScope=openid+ledger.read";
const CONSENT = "/oauth/consent?uid=uid-1&scope=openid+ledger.read";
const BOOKS = { id: "alice/books", name: "books", fullName: "alice/books" };

let server: LedgerServer;
let network: ApolloLink;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;
/** What the consent page asked of the authorization request. */
let consentRequests: string[];

/** What anybody may send, and what it changes on the server. */
const token = { token: "t", expireAt: "2099-01-01T00:00:00Z" };
const none = { token: null, expireAt: null, tokenExpireAt: null };
const forAnybody: Record<string, () => Record<string, unknown>> = {
  SignIn: () => {
    server.session = "alice";
    return { signIn: token };
  },
  SignUp: () => ({ signUp: { sessionId: "s-1", ...none } }),
  VerifySignUpOtp: () => {
    server.session = "alice";
    return { verifySignUpOtp: token };
  },
  SendForgotPasswordLink: () => ({ sendForgotPasswordLink: { success: true } }),
};
const accounts = new ApolloLink((operation, forward) => {
  const name = operation.operationName ?? "";
  if (name === "CreateLedger") {
    server.answers.ListLedgers = { listLedgers: [BOOKS] };
  }
  const answer = forAnybody[name];
  return answer
    ? new Observable((observer) => {
        observer.next({ data: answer() });
        observer.complete();
      })
    : forward(operation);
});

function buildRouter(url: string) {
  const localization = createLocalization();
  return createRouter({
    routeTree,
    context: { client, localization },
    isServer: false,
    history: createMemoryHistory({ initialEntries: [url] }),
    Wrap: ({ children }) => (
      <LocalizationProvider localization={localization}>
        <ApolloProvider client={client}>{children}</ApolloProvider>
      </LocalizationProvider>
    ),
  });
}

const settle = (ms = 500) => act(() => vi.advanceTimersByTimeAsync(ms));

/** Loads `url` as a new document, which keeps only the session. */
async function openPage(url: string) {
  cleanup();
  client?.stop();
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(vi.fn()),
      accounts,
      network,
    ]),
  });
  router = buildRouter(url);
  // Loads the page's code too, which takes real time.
  await router.load();
  render(<RouterProvider router={router} />);
  await settle();
}

/** The address that a sign-in opens as a new document. */
async function continueToNext() {
  await vi.waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
  const [next] = vi.mocked(hardNavigate).mock.calls[0];
  await openPage(next);
}

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), {
    target: { value },
  });
async function press(role: "button" | "link", name: string | RegExp) {
  fireEvent.click(await screen.findByRole(role, { name }));
  await settle();
}
async function signIn() {
  await screen.findByRole("heading", { name: "Welcome back" });
  type("Email address", "alice@example.test");
  type("Password", "correct horse");
  await press("button", "Sign In");
  await continueToNext();
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  network = scripted.link;
  server.session = null;
  server.answers = {
    ListLedgers: { listLedgers: [] },
    CreateLedger: { createLedger: BOOKS },
    DeploymentFeatureFlags: { featureFlags: { emailDelivery: true } },
    DeploymentInfo: {
      deploymentInfo: {
        selfHost: false,
        signUpOpen: true,
        oidcProviderName: "Example ID",
      },
    },
  };
  consentRequests = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    consentRequests.push(`${init?.method ?? "GET"} ${url}`);
    if (!url.endsWith("?uid=uid-1")) return new Response(null, { status: 404 });
    return Response.json({
      redirect: "app.example.test",
      clientName: "Example",
      vouchedBy: null,
      loopbackOnly: false,
    });
  });
  stubLocalStorage({});
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  // input-otp asks for it, and jsdom does not have it.
  Object.defineProperty(document, "elementFromPoint", {
    configurable: true,
    value: () => null,
  });
});
afterEach(async () => {
  await settle(1000);
  cleanup();
  client.stop();
  vi.mocked(hardNavigate).mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ways: [string, () => Promise<void>][] = [
  ["the sign-in form", signIn],
  [
    "sign-up",
    async () => {
      await press("link", "Sign Up");
      await screen.findByRole("heading", { name: "Create your account" });
      type("Email address", "alice@example.test");
      type("Password", "correct horse");
      type("Confirm Password", "correct horse");
      await press("button", "Create account");
      type("Enter the code", "1234");
      await settle();
      await continueToNext();
    },
  ],
  [
    "Forgot password and back",
    async () => {
      await press("link", "Forgot Password?");
      await screen.findByRole("heading", { name: "Forgot your password?" });
      type("Email address", "alice@example.test");
      await settle();
      await press("button", "Send reset link");
      await screen.findByText("Email sent!");
      await press("link", "Back to Sign in");
      await signIn();
    },
  ],
  [
    "a provider",
    async () => {
      const start = await screen.findByRole("link", { name: /Example ID/ });
      const { searchParams } = new URL(
        start.getAttribute("href")!,
        "https://beancount.io",
      );
      // The provider's callback signs in and leads to `next`.
      server.session = "alice";
      await openPage(searchParams.get("next") ?? "/auth/welcome");
    },
  ],
];

it.each(ways)(
  "%s leads back to Welcome, and the first ledger to the app's request",
  async (_name, way) => {
    await openPage(WELCOME);
    expect(router.state.location.pathname).toBe("/auth/login");

    await way();
    await screen.findByText("Create Your First Ledger");
    expect(router.state.location.href).toBe(WELCOME);

    await press("button", "Create Ledger");
    await screen.findByRole("heading", { name: "Choose a ledger" });
    expect(router.state.location.href).toBe(CONSENT);
    // The request was read for the user, and not answered.
    expect(consentRequests).toEqual(["GET /oauth/consent/requester?uid=uid-1"]);
  },
);

it("leads a user who has a ledger straight to the app's request", async () => {
  server.answers.ListLedgers = { listLedgers: [BOOKS] };
  await openPage(WELCOME);
  await signIn();
  await screen.findByRole("heading", { name: "Choose a ledger" });
  expect(router.state.location.href).toBe(CONSENT);
});

it.each([
  ["an invented", "uid-2", ["GET /oauth/consent/requester?uid=uid-2"]],
  ["a malformed", "//evil.example", []],
])(
  "refuses a request with %s id after the sign-in too",
  async (_kind, uid, asked) => {
    server.answers.ListLedgers = { listLedgers: [BOOKS] };
    const address = `/auth/welcome?oauthUid=${encodeURIComponent(uid)}`;
    await openPage(address);
    await signIn();
    expect(hardNavigate).toHaveBeenCalledWith(address);
    await screen.findByRole("heading", {
      name: "Authorization request unavailable",
    });
    expect(screen.queryByRole("button", { name: /Approve/ })).toBeNull();
    expect(consentRequests).toEqual(asked);
  },
);
