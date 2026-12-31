import { ApolloProvider, useQuery } from "@apollo/client/react";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createApolloCsrClient } from "@/common/apollo/factory.client";
import { redirectToLogin } from "@/common/lib/auth/redirect-to-login";
import { hardNavigate } from "@/common/lib/navigation/hard-navigate";
import {
  BillingSource,
  GetBillingStatusDocument,
  GetCurrentUserDocument,
  type GetBillingStatusQuery,
  type GetCurrentUserQuery,
} from "@/graphql/definitions";
import { stubLocalStorage } from "@/test/stub-local-storage";
import { DangerZoneSection } from "../danger-zone-section";

vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return routerMock;
});
vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));
vi.mock("@/common/lib/auth/redirect-to-login", () => ({
  redirectToLogin: vi.fn(),
}));
vi.mock("@/common/lib/navigation/hard-navigate", () => ({
  hardNavigate: vi.fn(),
}));

const profile: GetCurrentUserQuery = {
  userProfile: {
    __typename: "UserProfileResponse",
    locale: "en",
    defaultCurrency: "USD",
    lastName: null,
    id: "alice-id",
    firstName: null,
    emailReportStatus: null,
    email: "alice@example.test",
    username: "alice",
    tier: "FREE",
    hasEverSubscribed: false,
    limits: {
      __typename: "UserLimits",
      ledgersUsed: 1,
      ledgersMax: 3,
      collaboratorsPerLedgerMax: 1,
      maxDirectives: 1000,
    },
  },
};
const billing: GetBillingStatusQuery = {
  subscriptionStatus: {
    __typename: "CustomerSubscriptionStatus",
    hasActiveSubscription: false,
    billing: {
      __typename: "PlanBilling",
      source: BillingSource.None,
      duplicateBilling: false,
      stripeRenews: false,
      stripeStartsAt: null,
      store: null,
    },
  },
};

const server = { signedIn: true, refuseDeletion: false };

/** The API: once the account is gone, its session is refused. */
async function answer(_url: unknown, init: RequestInit) {
  const { operationName } = JSON.parse(String(init.body)) as {
    operationName: string;
  };
  const refuse = (code: string) =>
    Response.json({ errors: [{ message: "refused", extensions: { code } }] });
  if (operationName === "GetCurrentUser") {
    return Response.json({
      data: server.signedIn ? profile : { userProfile: null },
    });
  }
  if (!server.signedIn) return refuse("UNAUTHENTICATED");
  if (operationName === "GetBillingStatus") {
    return Response.json({ data: billing });
  }
  expect(operationName).toBe("DeleteAccount");
  if (server.refuseDeletion) return refuse("INTERNAL_SERVER_ERROR");
  server.signedIn = false;
  return Response.json({ data: { deleteAccount: true } });
}

/** The settings layout keeps a protected query mounted above the page. */
function LayoutBanner() {
  useQuery(GetBillingStatusDocument);
  return null;
}

const gtag = vi.fn();
const otherTab = vi.fn();
let otherTabChannel: BroadcastChannel;
let store: Map<string, string>;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers({ shouldAdvanceTime: true });
  server.signedIn = true;
  server.refuseDeletion = false;
  vi.stubGlobal("gtag", gtag);
  vi.stubGlobal("fetch", (url: unknown, init: RequestInit) =>
    answer(url, init),
  );
  store = stubLocalStorage({
    "beancount-query-history.alice-id": JSON.stringify(["SELECT 1"]),
    "beancount-query-history:signed-out": JSON.stringify(["SELECT 2"]),
    "vite-ui-theme": "dark",
  });
  otherTabChannel = new BroadcastChannel("beancount-session");
  otherTabChannel.onmessage = ({ data }) => otherTab(data);
});

afterEach(() => {
  otherTabChannel.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function deleteAccount() {
  const client = createApolloCsrClient();
  await client.clearStore();
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
  render(
    <ApolloProvider client={client}>
      <LayoutBanner />
      <DangerZoneSection />
    </ApolloProvider>,
  );
  await user.click(screen.getByRole("button", { name: "Delete Account" }));
  await screen.findByText(/alice/);
  await user.type(screen.getByRole("textbox"), "alice");
  const confirm = screen.getByRole("button", {
    name: "Yes, Delete My Account",
  });
  await waitFor(() => expect(confirm).toBeEnabled());
  await user.click(confirm);
  return client;
}

it("ends the session here and in other tabs, then opens sign-in once the toast was readable", async () => {
  const client = await deleteAccount();

  await waitFor(() =>
    expect(toast.success).toHaveBeenCalledWith("Account deleted successfully"),
  );
  expect([...store.keys()]).toEqual(["vite-ui-theme"]);
  expect(gtag).toHaveBeenCalledWith("set", { user_id: null });
  await waitFor(() => expect(otherTab).toHaveBeenCalledWith("signed-out"));
  expect(client.readQuery({ query: GetCurrentUserDocument })).toEqual({
    userProfile: null,
  });
  // Nothing on the page may ask again, or be asked for, without a session.
  expect(
    screen.getByRole("button", { name: "Delete Account", hidden: true }),
  ).toBeDisabled();
  expect(redirectToLogin).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(2000));

  expect(redirectToLogin).toHaveBeenCalledOnce();
  expect(hardNavigate).not.toHaveBeenCalled();
});

it("changes nothing when the deletion is refused", async () => {
  server.refuseDeletion = true;
  await deleteAccount();

  await waitFor(() => expect(toast.error).toHaveBeenCalledOnce());
  await act(() => vi.advanceTimersByTimeAsync(2000));

  expect(toast.success).not.toHaveBeenCalled();
  expect(store.size).toBe(3);
  expect(gtag).not.toHaveBeenCalled();
  expect(otherTab).not.toHaveBeenCalled();
  expect(redirectToLogin).not.toHaveBeenCalled();
  expect(
    screen.getByRole("button", { name: "Yes, Delete My Account" }),
  ).toBeEnabled();
});
