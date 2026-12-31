/**
 * While the server cannot say who is signed in, the pages that send a reader
 * without a user to sign in, or start them at a sign-in step, say that it is
 * not available. A signed-in user is not asked for a password that will not
 * help, and an app's or agent's request goes on where it was
 * (w31-routine/721). The real routes, session link and Apollo cache run here;
 * only the network answers are scripted.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authErrorLink } from "@/common/apollo/links/auth-error-link";
import { createSessionLink } from "@/common/apollo/links/session-link";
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

let server: LedgerServer;
let client: ApolloClient;
let router: ReturnType<typeof buildRouter>;
/** What the consent pages asked of the authorization request. */
let consentRequests: string[];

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

async function openPage(url: string) {
  router = buildRouter(url);
  // Loads the page's code too, which takes real time.
  await router.load();
  render(<RouterProvider router={router} />);
  await settle(1000);
}

const address = () => router.state.location.href;
const tryAgain = () => screen.getByRole("button", { name: "Try Again" });
const passwordField = () => document.querySelector("input[type=password]");
async function expectPage(at: string, title: string) {
  const heading = { selector: "h1, [data-slot=card-title]" };
  // The page's code may still have to load, which takes real time. A consent
  // page then asks who wants access, under the same title.
  await screen.findByText(title, heading);
  await settle();
  expect(screen.getByText(title, heading)).toBeVisible();
  expect(address()).toBe(at);
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  const scripted = createLedgerServer();
  server = scripted.server;
  server.answers.ListLedgers = { listLedgers: [] };
  client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([
      authErrorLink,
      createSessionLink(vi.fn()),
      scripted.link,
    ]),
  });
  consentRequests = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    consentRequests.push(`${init?.method ?? "GET"} ${url}`);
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
});
afterEach(async () => {
  await settle(1000);
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const CONSENT = "/oauth/consent?uid=uid-1&scope=openid";
const IDENTITY = "/oauth/identity-consent?uid=uid-1";
const MOBILE = "/oauth/mobile-consent?uid=uid-1&scope=openid";
const MOBILE_CHOICE = `${MOBILE}&screen_hint=select_account`;

/** Each page, and the address and title it leads its user and nobody to. */
const pages: [string, [string, string], [string, string]][] = [
  [
    "/",
    ["/auth/welcome", "Create Your First Ledger"],
    ["/auth/login", "Welcome back"],
  ],
  [
    "/auth/welcome?lang=en",
    ["/auth/welcome?lang=en", "Create Your First Ledger"],
    ["/auth/login?lang=en", "Welcome back"],
  ],
  [
    "/auth/login/device",
    ["/auth/login/device", "Authorize a device"],
    ["/auth/login?next=%2Fauth%2Flogin%2Fdevice", "Welcome back"],
  ],
  [
    "/auth/callback?oneTimeToken=once",
    ["/auth/welcome", "Create Your First Ledger"],
    ["/auth/login", "Welcome back"],
  ],
  [CONSENT, [CONSENT, "Choose a ledger"], [CONSENT, "Sign in to continue"]],
  [
    IDENTITY,
    [IDENTITY, "Continue to sign in"],
    [IDENTITY, "Sign in to continue"],
  ],
  [
    MOBILE,
    [MOBILE, "Allow Beancount Mobile?"],
    [MOBILE, "Sign in to Beancount"],
  ],
  [
    MOBILE_CHOICE,
    [MOBILE_CHOICE, "Which account should the app use?"],
    [MOBILE_CHOICE, "Sign in to Beancount"],
  ],
];

describe.each(pages)(
  "%s",
  (url, [userAt, userSees], [nobodyAt, nobodySees]) => {
    async function openWhileDown() {
      server.userDown = true;
      await openPage(url);
      expect(screen.getByText(/^Connection problem/)).toBeVisible();
      expect(passwordField()).toBeNull();
      expect(address()).toBe(url);
      // Still down.
      fireEvent.click(tryAgain());
      await settle();
      expect(tryAgain()).toBeVisible();
      expect(passwordField()).toBeNull();
      expect(address()).toBe(url);
      // An app's request is neither read nor answered until then.
      expect(consentRequests).toEqual([]);
      server.userDown = false;
    }

    it("goes on for its user once the server can be asked", async () => {
      await openWhileDown();
      fireEvent.click(tryAgain());
      await expectPage(userAt, userSees);
      expect(passwordField()).toBeNull();
    });

    it("asks nobody to sign in only once the server says so", async () => {
      await openWhileDown();
      server.session = null;
      fireEvent.click(tryAgain());
      await expectPage(nobodyAt, nobodySees);
      expect(passwordField()).toBeVisible();
    });

    it("asks nobody to sign in at the same address when there was no failure", async () => {
      server.session = null;
      await openPage(url);
      await expectPage(nobodyAt, nobodySees);
    });
  },
);

it("goes on to the app's request from Welcome, and without a click", async () => {
  server.answers.ListLedgers = { listLedgers: [{ id: "alice/books" }] };
  server.userDown = true;
  await openPage("/auth/welcome?oauthUid=uid-1&oauthScope=openid");
  expect(tryAgain()).toBeVisible();
  server.userDown = false;
  await settle(31_000);
  await expectPage(CONSENT, "Choose a ledger");
  expect(consentRequests).toEqual(["GET /oauth/consent/requester?uid=uid-1"]);
});

// On the server's error page, the check that asks again stays as well.
it.each([
  ["/settings/general", "/settings/general", "General"],
  ["/ledger", "/ledger", "Dashboard"],
  ["/ledger-gallery", "/ledger-gallery", "Ledger Gallery"],
  ["/ledger/0/income_statement", "/ledger", "Dashboard"],
])("goes on from %s to %s, without a click", async (url, at, title) => {
  const news = { getFeed: { items: [], total: 0, hasMore: false } };
  Object.assign(server.answers, { GetFeed: news, GetChangelog: news });
  server.userDown = true;
  await openPage(url);
  expect(tryAgain()).toBeVisible();
  expect(address()).toBe(url);
  server.userDown = false;
  await settle(31_000);
  await expectPage(at, title);
});
