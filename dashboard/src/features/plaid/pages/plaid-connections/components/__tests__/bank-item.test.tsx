import { MockedProvider } from "@apollo/client/testing/react";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { GraphQLError, type GraphQLErrorExtensions } from "graphql";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CreatePlaidUpdateModeLinkTokenDocument,
  GetPlaidItemsDocument,
} from "@/graphql/definitions";
import en from "@/i18n/locales/en";
import type { PlaidItem } from "../../../../types";
import { BankItem } from "../bank-item";

vi.mock("sonner", () => ({
  toast: { error: vi.fn(), success: vi.fn(), info: vi.fn() },
}));
vi.mock("react-plaid-link", () => ({
  usePlaidLink: () => ({ open: vi.fn(), ready: false, error: null }),
}));
vi.mock("../account-mapping-form", () => ({ AccountMappingForm: () => null }));

const ledgerId = "alice/personal";
const UNREADABLE = en["plaid.bankLinkUnreadable"];

const bank = (status: PlaidItem["status"]): PlaidItem => ({
  __typename: "PlaidItemType",
  id: "pitm_a",
  institutionName: "Synthetic Bank",
  status,
  errorMessage: null,
  createdAt: "2026-07-22T09:00:00.000Z",
  lastSync: null,
});

/** The bank as Manage Banks shows it, on a server that refuses to open Link. */
function mount(
  status: PlaidItem["status"],
  extensions: GraphQLErrorExtensions,
) {
  render(
    <MockedProvider
      mocks={[
        {
          request: { query: GetPlaidItemsDocument, variables: { ledgerId } },
          result: { data: { getPlaidItems: [bank(status)] } },
          delay: 0,
        },
        {
          request: {
            query: CreatePlaidUpdateModeLinkTokenDocument,
            variables: () => true,
          },
          result: {
            errors: [
              new GraphQLError("The server's own words", { extensions }),
            ],
          },
          delay: 0,
          maxUsageCount: Number.POSITIVE_INFINITY,
        },
      ]}
    >
      <BankItem item={bank(status)} ledgerId={ledgerId} />
    </MockedProvider>,
  );
}

const ACTIONS = [
  {
    action: "Reconnect Bank",
    status: "requires_reauth",
    title: "Reconnection Failed",
  },
  {
    action: "Manage accounts",
    status: "active",
    title: "Could not update accounts",
  },
] as const;

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe.each(ACTIONS)("$action, refused by the server", (row) => {
  async function refusedWith(extensions: GraphQLErrorExtensions) {
    // The token hook logs every refusal.
    vi.spyOn(console, "error").mockImplementation(() => {});
    mount(row.status, extensions);
    await userEvent
      .setup()
      .click(screen.getByRole("button", { name: row.action }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    return vi.mocked(toast.error).mock.calls[0];
  }

  it("says what an unreadable bank link means, long enough to read it", async () => {
    expect(
      await refusedWith({
        code: "BAD_USER_INPUT",
        reasonCode: "BANK_LINK_UNREADABLE",
      }),
    ).toEqual([row.title, { description: UNREADABLE, duration: 30_000 }]);
    expect(screen.getByRole("button", { name: "Disconnect" })).toBeEnabled();
  });

  it.each([
    [
      "a refused input",
      { code: "BAD_USER_INPUT" },
      "Some of the information provided is invalid. Please check and try again.",
    ],
    [
      "an expired login",
      { code: "BAD_USER_INPUT", reasonCode: "BANK_LOGIN_REQUIRED" },
      "Some of the information provided is invalid. Please check and try again.",
    ],
    [
      "a server failure",
      { code: "INTERNAL_SERVER_ERROR" },
      "Something went wrong on our end. Please try again later.",
    ],
  ])("keeps today's text for %s", async (_case, extensions, description) => {
    expect(await refusedWith(extensions)).toEqual([
      row.title,
      { description, duration: 6000 },
    ]);
  });

  it("can be pressed again half a second after the refusal", async () => {
    await refusedWith({ code: "BAD_USER_INPUT" });
    const button = screen.getByRole("button", { name: row.action });
    // Until then a press asks the server for nothing.
    await userEvent.click(button);
    expect(toast.error).toHaveBeenCalledTimes(1);

    await waitFor(
      async () => {
        await userEvent.click(button);
        expect(toast.error).toHaveBeenCalledTimes(2);
      },
      { timeout: 3000 },
    );
  });
});
