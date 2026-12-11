import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BillingSource } from "@/graphql/definitions";
import { DangerZoneSection } from "../danger-zone-section";

/**
 * ADR 001 D10: deleting the account cancels Stripe and Google Play renewals,
 * but nobody except the subscriber can cancel an App Store subscription. So
 * before deletion is confirmed, the dialog says Apple keeps billing, and it
 * does not let the deletion go ahead on a billing read that failed.
 */

const { billingRead, refetch } = vi.hoisted(() => ({
  billingRead: vi.fn(),
  refetch: vi.fn(),
}));

vi.mock("@apollo/client/react", async () => {
  const { GetCurrentUserDocument } = await import("@/graphql/definitions");
  return {
    useQuery: (document: unknown) =>
      document === GetCurrentUserDocument
        ? { data: { userProfile: { username: "alice" } } }
        : { ...billingRead(), refetch },
    useMutation: () => [vi.fn(), { loading: false }],
  };
});

vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return { ...routerMock, useNavigate: () => vi.fn() };
});

vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({ t: (key: string) => key }),
}));

vi.mock("@/common/hooks/use-apollo-cache", () => ({
  useApolloCacheClear: () => vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: vi.fn(), success: vi.fn() } }));

function billing(
  source: BillingSource,
  store: { provider: BillingSource; willRenew: boolean } | null,
) {
  return {
    data: {
      subscriptionStatus: {
        hasActiveSubscription: source === BillingSource.Stripe,
        billing: {
          source,
          duplicateBilling: false,
          stripeRenews: source === BillingSource.Stripe,
          stripeStartsAt: null,
          store: store && {
            ...store,
            status: "ACTIVE",
            managementUrl: null,
          },
        },
      },
    },
    loading: false,
    error: undefined,
  };
}

async function openDialog() {
  const user = userEvent.setup();
  render(<DangerZoneSection />);
  await user.click(
    screen.getByRole("button", { name: "userSettings.deleteAccount" }),
  );
  return user;
}

const confirmButton = () =>
  screen.getByRole("button", { name: "userSettings.yesDeleteMyAccount" });

beforeEach(() => {
  vi.clearAllMocks();
});

describe("Delete Account and an App Store subscription", () => {
  it("warns that Apple keeps billing a renewing App Store plan", async () => {
    billingRead.mockReturnValue(
      billing(BillingSource.AppStore, {
        provider: BillingSource.AppStore,
        willRenew: true,
      }),
    );

    const user = await openDialog();

    const warning = screen.getByRole("alert");
    expect(warning).toHaveTextContent(
      "userSettings.deleteAccountAppStoreTitle",
    );
    expect(warning).toHaveTextContent(
      "userSettings.deleteAccountAppStoreMessage",
    );
    expect(warning).toHaveTextContent("userSettings.appStoreManagePath");
    // A warning, not a refusal: the subscriber may still delete.
    await user.type(screen.getByRole("textbox"), "alice");
    expect(confirmButton()).toBeEnabled();
  });

  const noWarning: Array<
    [
      string,
      BillingSource,
      { provider: BillingSource; willRenew: boolean } | null,
    ]
  > = [
    [
      "an App Store plan that will not renew",
      BillingSource.AppStore,
      { provider: BillingSource.AppStore, willRenew: false },
    ],
    [
      "a Google Play plan, which deletion cancels",
      BillingSource.GooglePlay,
      { provider: BillingSource.GooglePlay, willRenew: true },
    ],
    ["a Stripe plan, which deletion cancels", BillingSource.Stripe, null],
    ["no plan", BillingSource.None, null],
  ];
  it.each(noWarning)("says nothing more for %s", async (_, source, store) => {
    billingRead.mockReturnValue(billing(source, store));

    const user = await openDialog();

    expect(
      screen.queryByText("userSettings.deleteAccountAppStoreTitle"),
    ).toBeNull();
    await user.type(screen.getByRole("textbox"), "alice");
    expect(confirmButton()).toBeEnabled();
  });

  it("does not confirm before the billing read answers", async () => {
    billingRead.mockReturnValue({
      data: undefined,
      loading: true,
      error: undefined,
    });

    const user = await openDialog();
    await user.type(screen.getByRole("textbox"), "alice");

    expect(confirmButton()).toBeDisabled();
  });

  it("offers Try Again, and no confirmation, when the billing read fails", async () => {
    billingRead.mockReturnValue({
      data: undefined,
      loading: false,
      error: new Error("network down"),
    });
    refetch.mockResolvedValue({});

    const user = await openDialog();
    await user.type(screen.getByRole("textbox"), "alice");

    expect(confirmButton()).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "common.tryAgain" }));
    expect(refetch).toHaveBeenCalled();
  });
});
