import type { DocumentNode } from "@apollo/client";
import type { MockLink } from "@apollo/client/testing";
import { MockedProvider } from "@apollo/client/testing/react";
import { act, renderHook, waitFor } from "@testing-library/react";
import { GraphQLError } from "graphql";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CreatePlaidLinkTokenDocument,
  CreatePlaidUpdateModeLinkTokenDocument,
  ExchangePlaidPublicTokenDocument,
  ReconcilePlaidAccountsDocument,
  RefreshPlaidItemStatusDocument,
} from "@/graphql/definitions";
import { usePlaidConnection } from "../use-plaid-connection";
import { usePlaidManageAccounts } from "../use-plaid-manage-accounts";
import { usePlaidReauth } from "../use-plaid-reauth";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
// Plaid's window, in which the user finishes at once.
vi.mock("react-plaid-link", () => ({
  usePlaidLink: (config: {
    token: string | null;
    onSuccess: (publicToken: string) => void;
  }) => ({
    open: () => config.onSuccess("public-token"),
    ready: !!config.token,
    error: null,
  }),
}));

const ledgerId = "alice/personal";
const itemId = "pitm_a";

const FLOWS = [
  {
    flow: "Connect Bank",
    useFlow: () => {
      const { connect, ...state } = usePlaidConnection({ ledgerId });
      return { start: connect, ...state };
    },
    tokenDocument: CreatePlaidLinkTokenDocument,
    tokenData: { createPlaidLinkToken: { linkToken: "link-token" } },
    call: "token exchange",
    callDocument: ExchangePlaidPublicTokenDocument,
    tokenTitle: "Connection Failed",
    callTitle: "Connection Failed",
  },
  {
    flow: "Reconnect",
    useFlow: () => {
      const { reconnect, ...state } = usePlaidReauth({ itemId, ledgerId });
      return { start: reconnect, ...state };
    },
    tokenDocument: CreatePlaidUpdateModeLinkTokenDocument,
    tokenData: { createPlaidUpdateModeLinkToken: { linkToken: "link-token" } },
    call: "status refresh",
    callDocument: RefreshPlaidItemStatusDocument,
    tokenTitle: "Reconnection Failed",
    // The bank itself is reconnected by then, and the toast says so.
    callTitle: "Status Update Failed",
  },
  {
    flow: "Manage accounts",
    useFlow: () => {
      const { manageAccounts, ...state } = usePlaidManageAccounts({
        itemId,
        ledgerId,
      });
      return { start: manageAccounts, ...state };
    },
    tokenDocument: CreatePlaidUpdateModeLinkTokenDocument,
    tokenData: { createPlaidUpdateModeLinkToken: { linkToken: "link-token" } },
    call: "account reconcile",
    callDocument: ReconcilePlaidAccountsDocument,
    tokenTitle: "Could not update accounts",
    callTitle: "Could not update accounts",
  },
];

const refused = (
  query: DocumentNode,
  beforeAnswer = () => {},
): MockLink.MockedResponse => ({
  request: { query, variables: () => true },
  result: () => {
    beforeAnswer();
    return {
      errors: [
        new GraphQLError("The server's own words", {
          extensions: { code: "INTERNAL_SERVER_ERROR" },
        }),
      ],
    };
  },
  delay: 0,
  maxUsageCount: Number.POSITIVE_INFINITY,
});

const answered = (
  query: DocumentNode,
  data: Record<string, unknown>,
  times = Number.POSITIVE_INFINITY,
): MockLink.MockedResponse => ({
  request: { query, variables: () => true },
  result: { data },
  delay: 0,
  maxUsageCount: times,
});

const titles = () => vi.mocked(toast.error).mock.calls.map(([title]) => title);

beforeEach(() => {
  // The token and exchange hooks log every refusal.
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.clearAllMocks();
});

// `t` is new at every render, so an effect that depends on it says a kept
// error again each time (w31-routine/686).
describe.each(FLOWS)("$flow, when a call fails", (row) => {
  function mount(mocks: MockLink.MockedResponse[]) {
    const view = renderHook(row.useFlow, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <MockedProvider mocks={mocks}>{children}</MockedProvider>
      ),
    });
    return {
      ...view,
      // Connect Bank's own promise rejects with a refused link token.
      press: () =>
        act(() => void view.result.current.start().catch(() => undefined)),
      /** The delayed reset has run: the flow is idle and its error is gone. */
      reset: () =>
        waitFor(
          () =>
            expect(view.result.current).toMatchObject({
              isLoading: false,
              error: null,
            }),
          { timeout: 5000 },
        ),
    };
  }

  it(`says a refused ${row.call} once, and again when the next attempt fails`, async () => {
    const { result, rerender, press, reset } = mount([
      answered(row.tokenDocument, row.tokenData),
      refused(row.callDocument),
    ]);

    press();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    for (let i = 0; i < 3; i++) rerender();
    expect(titles()).toEqual([row.callTitle]);

    await reset();
    rerender();
    expect(titles()).toEqual([row.callTitle]);

    press();
    // The first attempt's error no longer hides that this one is running.
    expect(result.current.isLoading).toBe(true);
    await waitFor(() => expect(titles()).toHaveLength(2));
    await reset();
    expect(titles()).toEqual([row.callTitle, row.callTitle]);
  });

  // An effect no longer runs by then (w31-routine/689).
  it(`says a refused ${row.call} once when the page is left before the answer`, async () => {
    const leave = vi.fn(() => view.unmount());
    const view = mount([
      answered(row.tokenDocument, row.tokenData),
      refused(row.callDocument, leave),
    ]);

    view.press();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(leave).toHaveBeenCalledOnce();
    expect(titles()).toEqual([row.callTitle]);
  });

  it("says a refused link token once", async () => {
    const { rerender, press, reset } = mount([refused(row.tokenDocument)]);

    press();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    for (let i = 0; i < 3; i++) rerender();
    await reset();
    expect(titles()).toEqual([row.tokenTitle]);
  });

  it(`does not say the ${row.call}'s error again after a later refused link token`, async () => {
    const { rerender, press, reset } = mount([
      answered(row.tokenDocument, row.tokenData, 1),
      refused(row.tokenDocument),
      refused(row.callDocument),
    ]);

    press();
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    await reset();

    press();
    await waitFor(() => expect(titles()).toHaveLength(2));
    await reset();
    rerender();
    expect(titles()).toEqual([row.callTitle, row.tokenTitle]);
  });
});
