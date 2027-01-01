/**
 * Whoever resets a forgotten password does it in the page that the mailed link
 * opens, often in a tab of its own. That page did not know where they came
 * from, so an app that had asked for access was left waiting
 * (w31-routine/742). The real routes, forms and session link run here; only the
 * network answers are scripted, and the mailed link is written as the API
 * writes it. The API is deployed on its own, so its older schema is asked too.
 */
import { readFileSync } from "node:fs";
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
import { buildSchema, validate, type GraphQLSchema } from "graphql";
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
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
// jsdom cannot load a document: note the address that the real one asks for.
const { replaced } = vi.hoisted(() => ({ replaced: vi.fn() }));
vi.mock("@/common/lib/auth/redirect-to-login", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("@/common/lib/auth/redirect-to-login")
    >();
  return {
    redirectToLogin: (_location: unknown, next?: string) =>
      real.redirectToLogin({ replace: replaced }, next),
  };
});

const EMAIL = "alice@example.test";
const CONSENT = "/oauth/consent?uid=uid-1&scope=openid+ledger.read";
const TOKEN = "ab12".repeat(16);
const withNext = (path: string, next: string) =>
  `${path}?next=${encodeURIComponent(next)}`;

/** The API's schema, and the one it had before it knew `returnTo`. */
let current: GraphQLSchema;
let older: GraphQLSchema;
let api: GraphQLSchema;
let server: LedgerServer;
let network: ApolloLink;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;
/** What was asked of the reset mutation, and how often it ran. */
let asked: Record<string, unknown>[];
let mails: { email: string; returnTo?: string }[];
/** The code with which the API refuses a request that it understands. */
let refusal: string | undefined;

function sendMail(operation: ApolloLink.Operation): ApolloLink.Result {
  const refuse = (message: string, code: string) => ({
    errors: [{ message, extensions: { code } }],
  });
  asked.push(operation.variables);
  const [unknown] = validate(api, operation.query);
  if (unknown) return refuse(unknown.message, "GRAPHQL_VALIDATION_FAILED");
  const mail = operation.variables as (typeof mails)[number];
  if (refusal) return refuse("Refused", refusal);
  if ((mail.returnTo?.length ?? 0) > 2048)
    return refuse("returnTo is too long", "BAD_USER_INPUT");
  mails.push(mail);
  return { data: { sendForgotPasswordLink: { success: true } } };
}

const accounts = new ApolloLink((operation, forward) => {
  const answers: Record<string, () => ApolloLink.Result> = {
    SendForgotPasswordLink: () => sendMail(operation),
    SendForgotPasswordLinkWithoutReturn: () => sendMail(operation),
    ResetPassword: () => ({ data: { resetPassword: { success: true } } }),
    SignIn: () => {
      server.session = "alice";
      return {
        data: { signIn: { token: "t", expireAt: "2099-01-01T00:00:00Z" } },
      };
    },
  };
  const answer = answers[operation.operationName ?? ""];
  return answer
    ? new Observable((observer) => {
        observer.next(answer());
        observer.complete();
      })
    : forward(operation);
});

/** The link in the last mail, as `auth-mail-service.ts` writes it. */
function mailedLink(): string {
  const search = new URLSearchParams({ token: TOKEN });
  const { returnTo } = mails.at(-1)!;
  if (returnTo) search.set("next", returnTo);
  return `/auth/reset-password/?${search.toString()}`;
}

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

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label, { selector: "input" }), {
    target: { value },
  });
async function press(role: "button" | "link", name: string) {
  fireEvent.click(await screen.findByRole(role, { name }));
  await settle();
}
async function askForMail() {
  await screen.findByRole("heading", { name: "Forgot your password?" });
  type("Email address", EMAIL);
  await settle();
  await press("button", "Send reset link");
}
async function resetPassword() {
  await screen.findByRole("heading", { name: "Reset your password" });
  type("New Password", "correct horse");
  type("Confirm New Password", "correct horse");
  await press("button", "Reset password");
  await screen.findByText("Password reset successful!");
}
/** The address that the finished reset leads to. */
async function afterReset(): Promise<string> {
  await resetPassword();
  await settle(2000);
  expect(replaced).toHaveBeenCalledOnce();
  return replaced.mock.calls[0][0];
}
const href = (name: string) =>
  screen.getByRole("link", { name }).getAttribute("href");

beforeAll(() => {
  const sdl = readFileSync("api-gateway.graphql", "utf8");
  const olderSdl = sdl.replace(
    "sendForgotPasswordLink(email: String!, returnTo: String)",
    "sendForgotPasswordLink(email: String!)",
  );
  expect(olderSdl).not.toBe(sdl);
  const build = (source: string) =>
    buildSchema(source, { assumeValidSDL: true });
  current = build(sdl);
  older = build(olderSdl);
});
beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  network = scripted.link;
  server.session = null;
  server.answers = {
    ListLedgers: {
      listLedgers: [
        { id: "alice/books", name: "books", fullName: "alice/books" },
      ],
    },
    DeploymentFeatureFlags: { featureFlags: { emailDelivery: true } },
    DeploymentInfo: {
      deploymentInfo: {
        selfHost: false,
        signUpOpen: true,
        oidcProviderName: null,
      },
    },
    ValidateEmailToken: { validateEmailToken: { isValid: true } },
  };
  api = current;
  asked = [];
  mails = [];
  refusal = undefined;
  vi.stubGlobal("fetch", async () =>
    Response.json({
      redirect: "app.example.test",
      clientName: "Example",
      vouchedBy: null,
      loopbackOnly: false,
    }),
  );
  stubLocalStorage({});
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: matchesViewport(query),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
});
afterEach(async () => {
  await settle(1000);
  cleanup();
  client.stop();
  replaced.mockReset();
  vi.mocked(hardNavigate).mockReset();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("a reset that began on the way to a page", () => {
  it("leads back to it after the sign-in, from the mailed link alone", async () => {
    await openPage(withNext("/auth/forgot-password", CONSENT));
    await askForMail();
    await screen.findByText("Email sent!");
    expect(asked).toEqual([{ email: EMAIL, returnTo: CONSENT }]);

    await openPage(mailedLink());
    const login = await afterReset();
    expect(login).toBe(withNext("/auth/login", CONSENT));

    await openPage(login);
    await screen.findByRole("heading", { name: "Welcome back" });
    type("Email address", EMAIL);
    type("Password", "correct horse");
    await press("button", "Sign In");
    await vi.waitFor(() => expect(hardNavigate).toHaveBeenCalledOnce());
    expect(hardNavigate).toHaveBeenCalledWith(CONSENT);

    await openPage(CONSENT);
    await screen.findByRole("heading", { name: "Choose a ledger" });
  });

  it.each([
    CONSENT,
    "/oauth/identity-consent?uid=uid-1",
    "/oauth/mobile-consent?uid=uid-1&scope=openid",
  ])("takes the request of %s along", async (page) => {
    await openPage(page);
    await press("button", "Forgot Password?");
    await askForMail();
    await screen.findByText("Email sent!");
    expect(mails).toEqual([{ email: EMAIL, returnTo: page }]);
  });
});

describe("the mail is asked for", () => {
  it("as before when there is no page to go back to", async () => {
    await openPage("/auth/forgot-password");
    await askForMail();
    await screen.findByText("Email sent!");
    expect(asked).toEqual([{ email: EMAIL }]);

    await openPage(mailedLink());
    expect(await afterReset()).toBe("/auth/login");
  });

  it("without the page when the API does not know the argument yet", async () => {
    api = older;
    await openPage(withNext("/auth/forgot-password", CONSENT));
    await askForMail();
    await screen.findByText("Email sent!");
    expect(asked).toEqual([
      { email: EMAIL, returnTo: CONSENT },
      { email: EMAIL },
    ]);
    expect(mails).toEqual([{ email: EMAIL }]);
  });

  it("without the page when the API refuses its address", async () => {
    const long = `/ledger/alice/books/query?q=${"a".repeat(2048)}`;
    await openPage(withNext("/auth/forgot-password", long));
    await askForMail();
    await screen.findByText("Email sent!");
    expect(mails).toEqual([{ email: EMAIL }]);
  });

  it.each(["RATE_LIMITED", "SERVICE_UNAVAILABLE"])(
    "once when the answer is %s",
    async (code) => {
      refusal = code;
      await openPage(withNext("/auth/forgot-password", CONSENT));
      await askForMail();
      await screen.findByRole("alert");
      expect(asked).toHaveLength(1);
    },
  );

  it("without an address that leads to another site", async () => {
    await openPage(withNext("/auth/forgot-password", "//evil.example"));
    await askForMail();
    await screen.findByText("Email sent!");
    expect(asked).toEqual([{ email: EMAIL }]);
  });
});

describe("the page that the mailed link opens", () => {
  const page = `/auth/reset-password?token=${TOKEN}&next=`;

  it.each([
    "//evil.example",
    "https://evil.example/x",
    "/\\evil.example",
    "/%09/evil.example",
    "javascript:alert(1)",
    '["/ledger"]',
  ])("drops a way back that reads %s", async (next) => {
    await openPage(page + encodeURIComponent(next));
    expect(href("Back to Sign in")).toBe("/auth/login");
    expect(await afterReset()).toBe("/auth/login");
  });

  it("keeps the way back when the link has expired", async () => {
    server.answers.ValidateEmailToken = {
      validateEmailToken: { isValid: false },
    };
    await openPage(page + encodeURIComponent(CONSENT));
    expect(href("Back to Sign in")).toBe(withNext("/auth/login", CONSENT));
    await press("link", "Request a new link");
    await askForMail();
    await screen.findByText("Email sent!");
    expect(mails).toEqual([{ email: EMAIL, returnTo: CONSENT }]);
  });

  it("no longer redirects once it has been left", async () => {
    await openPage(page + encodeURIComponent(CONSENT));
    await resetPassword();
    cleanup();
    await settle(5000);
    expect(replaced).not.toHaveBeenCalled();
  });
});
