/**
 * "Use another account" signs one user out and lets another sign in on the
 * same page, on purpose and with nothing kept. That page goes on to the
 * approval, and does not load anew as an open page does when somebody else
 * turns out to be signed in (w31-routine/720). The real page, sign-in form,
 * session link and Apollo cache run here.
 */
import { ApolloClient, ApolloLink, InMemoryCache } from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { of } from "rxjs";
import { afterEach, expect, it, vi } from "vitest";
import { createSessionLink } from "@/common/apollo/links/session-link";
import { reloadPage } from "@/common/lib/navigation/hard-navigate";
import { fetchUserProfile } from "@/common/server-fn/user";
import type { GetCurrentUserQuery } from "@/graphql/definitions";
import MobileOAuthConsentPage from "../mobile-consent";

vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  reloadPage: vi.fn(),
}));
vi.mock("@tanstack/react-router", () => ({
  getRouteApi: () => ({
    useSearch: () => ({ uid: "interaction-1", scope: "openid" }),
    useLoaderData: () => ({
      initialState: { step: "approve" },
    }),
  }),
  useLocation: () => ({ href: "/oauth/mobile-consent?uid=interaction-1" }),
  Link: ({ children }: { children: ReactNode }) => <a>{children}</a>,
}));

const profile = (name: string): GetCurrentUserQuery["userProfile"] => ({
  __typename: "UserProfileResponse",
  id: `${name}-id`,
  username: name,
  email: `${name}@example.test`,
  firstName: null,
  lastName: null,
  locale: "en",
  defaultCurrency: null,
  emailReportStatus: null,
  tier: "FREE",
  hasEverSubscribed: false,
  limits: {
    __typename: "UserLimits",
    ledgersUsed: 1,
    ledgersMax: 3,
    collaboratorsPerLedgerMax: 3,
    maxDirectives: 1000,
  },
});

afterEach(() => vi.unstubAllGlobals());

it("goes on to the approval for the other account", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      redirect: "beancount://oauth",
      clientName: "Beancount",
      vouchedBy: null,
      loopbackOnly: false,
    }),
  );
  let session: string | null = "alice";
  const requests: string[] = [];
  const server = new ApolloLink(({ operationName = "" }) => {
    requests.push(operationName);
    if (operationName === "Logout") {
      session = null;
      return of({
        data: { logout: { __typename: "LogoutResponse", success: true } },
      });
    }
    if (operationName === "SignIn") {
      session = "bob";
      return of({
        data: {
          signIn: {
            __typename: "TokenAuthResponse",
            token: "synthetic",
            expireAt: "2027-12-31T00:00:00Z",
          },
        },
      });
    }
    return of({
      data:
        operationName === "GetCurrentUser"
          ? { userProfile: session && profile(session) }
          : { deploymentInfo: null },
    });
  });
  const client = new ApolloClient({
    cache: new InMemoryCache(),
    link: ApolloLink.from([createSessionLink(vi.fn()), server]),
  });
  await fetchUserProfile(client);
  render(
    <ApolloProvider client={client}>
      <MobileOAuthConsentPage />
    </ApolloProvider>,
  );
  expect(
    await screen.findByText("Signed in as alice@example.test"),
  ).toBeVisible();
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: "Use another account" }),
  );
  await user.type(await screen.findByLabelText(/email/i), "bob@example.test");
  await user.type(screen.getByLabelText("Password"), "synthetic{Enter}");

  await waitFor(() => expect(requests).toContain("SignIn"));
  expect(
    await screen.findByRole("button", { name: "Approve access" }),
  ).toBeVisible();
  expect(
    await screen.findByText("Signed in as bob@example.test"),
  ).toBeVisible();
  expect(screen.queryByText(/alice@example\.test/)).toBeNull();
  expect(await fetchUserProfile(client)).toMatchObject({
    profile: { username: "bob" },
  });
  expect(reloadPage).not.toHaveBeenCalled();
  client.stop();
});
