/**
 * Billing reads the plan again after each action. When only that read failed,
 * the action was reported as failed (w31-routine/704): the reader could repeat
 * a change that was made, and was never asked to approve a payment that the
 * bank was holding. The real section, hooks, Apollo cache and toaster run
 * here. The network is scripted and Stripe.js is mocked: nothing is charged.
 */
import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { ApolloProvider } from "@apollo/client/react";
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
import { GraphQLError } from "graphql";
import { Toaster, toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import en from "@/i18n/locales/en";
import { SubscriptionSection } from "../subscription-section";
import { cyclePrice, planForPrice } from "../stripe-config";
import {
  MOCK_TIER_QUOTAS,
  mockActiveSubscriptionData,
} from "./subscription-test-utils";

const { approve } = vi.hoisted(() => ({ approve: vi.fn() }));
vi.mock("../bank-approval", () => ({ approveBankPayment: approve }));
vi.mock("@/features/user-settings/lib/celebrate", () => ({
  celebrate: vi.fn(async () => {}),
}));
vi.mock("@/common/analytics", () => ({ track: vi.fn() }));

const GROWTH = cyclePrice("growth", "yearly").priceId;
const PREMIUM = cyclePrice("premium", "yearly").priceId;
const ORGANIZATION = cyclePrice("organization", "yearly").priceId;
const PERIOD_END = "2027-06-15T12:00:00Z";

const PLAN_READS = [
  "GetCurrentUser",
  "GetSubscriptionStatus",
  "GetAiCfoUsage",
] as const;
type Read = (typeof PLAN_READS)[number] | "PreviewPlanChange";

/** The account as the server has it. */
const account = {
  priceId: GROWTH,
  ending: false,
  scheduled: null as string | null,
};
const server = {
  account,
  /** Reads that lose the connection. */
  failing: [] as readonly Read[],
  /** While set, a read of the subscription waits here. */
  held: undefined as (() => void)[] | undefined,
  /** What the next action does instead of answering. */
  action: undefined as "refuse" | "lose the answer" | undefined,
  /** The bank wants to approve the payment first. */
  bankAsks: false,
  /** Every action the page sent. */
  sent: [] as string[],
};

const tierOf = (priceId: string) =>
  planForPrice(priceId)!.tier.toUpperCase() as "GROWTH";

function subscriptionStatus() {
  const data = structuredClone(mockActiveSubscriptionData);
  const [subscription] = data.subscriptionStatus.subscriptions;
  const { priceId, ending, scheduled } = server.account;
  const { tier, cycle } = planForPrice(priceId)!;
  subscription.currentPeriodEnd = PERIOD_END;
  subscription.cancelAtPeriodEnd = ending;
  subscription.scheduledChange = scheduled
    ? {
        __typename: "ScheduledPlanChange",
        priceId: scheduled,
        effectiveAt: PERIOD_END,
      }
    : null;
  Object.assign(subscription.items[0].price, {
    id: priceId,
    amount: cyclePrice(tier, cycle).amount,
    interval: "year",
  });
  return data;
}

function preview(targetPriceId: string) {
  const { priceId } = server.account;
  const later = targetPriceId === PREMIUM;
  return {
    previewPlanChange: {
      kind: later ? "DOWNGRADE" : "UPGRADE",
      storeOverlap: null,
      refusal: null,
      effect: later ? "SCHEDULED" : "IMMEDIATE",
      currentPriceId: priceId,
      targetPriceId,
      currency: "usd",
      amountDueToday: later ? 0 : 380_000,
      creditApplied: 0,
      nextAmount: 479_988,
      nextChargeAt: PERIOD_END,
      effectiveAt: PERIOD_END,
      prorationDate: later ? null : 1_798_000_000,
      alternativePriceId: null,
      limitChanges: [],
      paymentMethod: null,
      replacesScheduledChange: null,
      withdrawsCancellation: false,
      ...(targetPriceId === priceId && {
        kind: null,
        refusal: "CURRENT_PLAN",
      }),
    },
  };
}

function changePlan(priceId: string) {
  const now = priceId !== PREMIUM;
  if (!server.bankAsks) {
    if (now) server.account = { ...account, priceId };
    else server.account = { ...server.account, scheduled: priceId };
  }
  return {
    changePlan: {
      status: server.bankAsks
        ? "REQUIRES_ACTION"
        : now
          ? "ACTIVE"
          : "SCHEDULED",
      kind: now ? "UPGRADE" : "DOWNGRADE",
      refusal: null,
      message: null,
      clientSecret: server.bankAsks ? "pi_1_secret_1" : null,
      hostedInvoiceUrl: server.bankAsks ? "https://invoice.invalid/in_1" : null,
      subscriptionId: "sub_123",
      newTier: tierOf(priceId),
      currentPeriodEnd: PERIOD_END,
      effectiveAt: now ? null : PERIOD_END,
      invoiceId: null,
      amountCharged: null,
      currency: null,
    },
  };
}

function update(field: string, changes: Partial<typeof account>) {
  server.account = { ...server.account, ...changes };
  return { [field]: { success: true, message: null } };
}

const reads: Record<string, (variables: { priceId: string }) => object> = {
  GetSubscriptionStatus: subscriptionStatus,
  GetCurrentUser: () => ({
    userProfile: {
      __typename: "UserProfileResponse",
      id: "user_1",
      username: "alice",
      email: "alice@example.com",
      firstName: null,
      lastName: null,
      locale: "en",
      defaultCurrency: null,
      emailReportStatus: null,
      hasEverSubscribed: true,
      tier: tierOf(server.account.priceId),
      limits: {
        __typename: "UserLimits",
        ledgersUsed: 1,
        ledgersMax: 20,
        collaboratorsPerLedgerMax: 10,
        maxDirectives: -1,
      },
    },
  }),
  GetAiCfoUsage: () => ({
    aiCfoUsage: { aiCfoTokensUsed: 5, aiCfoTokensMax: 2_000_000 },
  }),
  GetAllTierQuotas: () => ({ allTierQuotas: MOCK_TIER_QUOTAS }),
  DeploymentInfo: () => ({ deploymentInfo: null }),
  PreviewPlanChange: ({ priceId }) => preview(priceId),
};
const actions: typeof reads = {
  ChangePlan: ({ priceId }) => changePlan(priceId),
  CancelScheduledPlanChange: () =>
    update("cancelScheduledPlanChange", { scheduled: null }),
  CancelSubscription: () => update("cancelSubscription", { ending: true }),
  ResumeSubscription: () => update("resumeSubscription", { ending: false }),
};

/** Requests the server has not answered yet, but for those it holds. */
let pending = 0;
const later = (respond: () => void) => {
  pending++;
  setTimeout(() => {
    pending--;
    respond();
  });
};

const link = new ApolloLink(
  ({ operationName = "", variables }) =>
    new Observable((observer) => {
      const lose = () => observer.error(new TypeError("Failed to fetch"));
      const give = (data: object) => {
        observer.next({ data: data as Record<string, unknown> });
        observer.complete();
      };
      const input = variables as { priceId: string };
      const read = reads[operationName];
      if (read) {
        const respond = () =>
          server.failing.some((failing) => failing === operationName)
            ? lose()
            : give(read(input));
        if (server.held && operationName === "GetSubscriptionStatus")
          server.held.push(respond);
        else later(respond);
        return;
      }
      server.sent.push(operationName);
      later(() => {
        if (server.action === "refuse") {
          observer.next({
            errors: [
              new GraphQLError("The server's own words", {
                extensions: { code: "FORBIDDEN" },
              }),
            ],
          });
          observer.complete();
          return;
        }
        const data = actions[operationName](input);
        if (server.action) lose();
        else give(data);
      });
    }),
);

let client: ApolloClient;
const user = userEvent.setup();
/** Waits until every request is answered, and the answers are shown. */
async function settle() {
  for (let quiet = 0; quiet < 3; quiet = pending ? 0 : quiet + 1)
    await act(() => new Promise((done) => setTimeout(done, 10)));
}

const text = (key: string) => {
  const entry = en[key] as string | { message: string };
  return typeof entry === "string" ? entry : entry.message;
};
const OFFLINE = text("common.errors.network");
const REFUSED = text("common.errors.forbidden");

const toasts = () =>
  [...document.querySelectorAll<HTMLElement>("[data-sonner-toast]")]
    .map((shown) => shown.textContent)
    .reverse();
const refreshToast = `${OFFLINE}${text("common.tryAgain")}`;
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const planCard = (tier: string, name: string) =>
  within(screen.getByTestId(`plan-card-${tier}`)).getByRole("button", { name });
const inDialog = async (title: string, name: string | RegExp) =>
  within(await screen.findByRole("dialog", { name: title })).findByRole(
    "button",
    { name },
  );
const sheet = () => screen.queryByTestId("plan-change-sheet");
const pay = () => screen.queryByRole("button", { name: /and switch$/ });
/** The plan and price Billing says are current. */
const shownPlan = () =>
  `${within(screen.getByTestId("current-plan-banner")).getByRole("heading").textContent} ${screen.getByTestId("current-billing").textContent}`;

function openBilling() {
  return render(
    <ApolloProvider client={client}>
      <SubscriptionSection />
    </ApolloProvider>,
  );
}
async function tryAgain() {
  const shown = [
    ...document.querySelectorAll<HTMLElement>("[data-sonner-toast]"),
  ].find((each) => within(each).queryByRole("button", { name: "Try Again" }));
  fireEvent.click(within(shown!).getByRole("button", { name: "Try Again" }));
  await settle();
}

interface Action {
  action: string;
  from: Partial<typeof account>;
  /** Opens the action's dialog, if it has one. */
  open?: () => Promise<void>;
  confirm: () => Promise<void>;
  sends: string;
  done: string;
  /** What Billing shows once it has read the result. */
  shows: () => void;
}
const upgrade: Action = {
  action: "a change",
  from: {},
  open: () => user.click(planCard("ORGANIZATION", "Upgrade")),
  confirm: async () =>
    user.click(
      await inDialog("Change to Organization · Yearly", /and switch$/),
    ),
  sends: "ChangePlan",
  done: text("userSettings.subscriptionUpgraded"),
  shows: () => expect(shownPlan()).toMatch(/^Organization \$4,799\.88/),
};
const cancel: Action = {
  action: "a cancellation",
  from: {},
  open: () => user.click(button("Cancel Subscription")),
  confirm: async () =>
    user.click(await inDialog("Cancel Growth?", "Cancel Subscription")),
  sends: "CancelSubscription",
  done: text("userSettings.subscriptionCanceledSuccess"),
  shows: () => expect(button("Resume Subscription")).toBeEnabled(),
};
const ACTIONS: Action[] = [
  upgrade,
  {
    action: "a change for later",
    from: {},
    open: () => user.click(planCard("PREMIUM", "Downgrade")),
    confirm: async () =>
      user.click(
        await inDialog("Change to Premium · Yearly", "Schedule downgrade"),
      ),
    sends: "ChangePlan",
    done: "Scheduled for Jun 15, 2027. Nothing changes until then.",
    shows: () => expect(button("Keep current")).toBeEnabled(),
  },
  {
    action: "Keep current",
    from: { scheduled: PREMIUM },
    confirm: () => user.click(button("Keep current")),
    sends: "CancelScheduledPlanChange",
    done: text("userSettings.scheduledKept"),
    shows: () =>
      expect(screen.queryByTestId("scheduled-panel")).not.toBeInTheDocument(),
  },
  cancel,
  {
    action: "a resume",
    from: { ending: true },
    open: () => user.click(button("Resume Subscription")),
    confirm: async () =>
      user.click(
        await inDialog("Resume Subscription?", "Yes, Resume Subscription"),
      ),
    sends: "ResumeSubscription",
    done: text("userSettings.subscriptionResumedSuccess"),
    shows: () => expect(button("Cancel Subscription")).toBeEnabled(),
  },
];

/** Opens Billing, and the action's dialog on it. */
async function start({ from, open }: Action) {
  server.account = { ...account, ...from };
  const page = openBilling();
  await screen.findByTestId("current-plan-banner");
  await open?.();
  await settle();
  return page;
}

beforeEach(() => {
  Object.assign(server, {
    account,
    failing: [],
    held: undefined,
    action: undefined,
    bankAsks: false,
    sent: [],
  });
  approve.mockReset();
  client = new ApolloClient({ cache: new InMemoryCache(), link });
  // sonner follows the system colour scheme through matchMedia.
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  // The app shell's, which stays when the reader leaves Billing.
  render(<Toaster />);
});
afterEach(async () => {
  act(() => void toast.dismiss());
  await waitFor(() => expect(toasts()).toEqual([]));
  cleanup();
  client.stop();
  vi.unstubAllGlobals();
});

it.each(ACTIONS)(
  "announces $action that worked, and shows it",
  async (each) => {
    await start(each);
    await each.confirm();
    await settle();
    expect(toasts()).toEqual([each.done]);
    expect(screen.queryByRole("dialog")).toBeNull();
    each.shows();
    expect(server.sent).toEqual([each.sends]);
  },
);

describe("a Billing action that worked, when the read after it fails", () => {
  it.each(ACTIONS)(
    "announces $action, and says that the page is old until it could be read",
    async (each) => {
      await start(each);
      server.failing = PLAN_READS;
      await each.confirm();
      await settle();
      expect(toasts()).toEqual([each.done, refreshToast]);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(screen.getByTestId("current-plan-banner")).toBeInTheDocument();

      server.failing = [];
      await tryAgain();
      each.shows();
      await waitFor(() => expect(toasts()).toEqual([each.done]));
      expect(server.sent).toEqual([each.sends]);
    },
  );

  it.each(PLAN_READS)("says so when only %s fails", async (read) => {
    await start(upgrade);
    server.failing = [read];
    await upgrade.confirm();
    await settle();
    expect(toasts()).toEqual([upgrade.done, refreshToast]);
    // The answer to the change names the new plan.
    expect(shownPlan()).toMatch(/^Organization/);
  });

  it("reads the plan again when the reader comes back, and says so if that fails", async () => {
    const page = await start(cancel);
    server.failing = ["GetSubscriptionStatus"];
    await cancel.confirm();
    await settle();
    page.unmount();
    await waitFor(() => expect(toasts()).toEqual([cancel.done]));

    const again = openBilling();
    await settle();
    expect(screen.getByTestId("current-plan-banner")).toBeInTheDocument();
    expect(toasts()).toEqual([cancel.done, refreshToast]);
    again.unmount();

    server.failing = [];
    openBilling();
    await settle();
    cancel.shows();
  });
});

describe("a payment that the bank must approve, when the read after it fails", () => {
  beforeEach(async () => {
    await start(upgrade);
    server.bankAsks = true;
  });

  it("is approved in place, then announced", async () => {
    approve.mockImplementation(async () => {
      server.account = { ...account, priceId: ORGANIZATION };
      return "approved";
    });
    server.failing = PLAN_READS;
    await upgrade.confirm();
    await settle();
    expect(approve).toHaveBeenCalledExactlyOnceWith(
      "pi_1_secret_1",
      expect.stringMatching(/\/settings\/billing$/),
    );
    await waitFor(() => expect(toasts()).toEqual([upgrade.done, refreshToast]));
    expect(sheet()).toBeNull();

    server.failing = [];
    await tryAgain();
    upgrade.shows();
    expect(server.sent).toEqual(["ChangePlan"]);
  });

  it("starts before the read has ended", async () => {
    approve.mockReturnValue(new Promise(() => {}));
    server.held = [];
    await upgrade.confirm();
    await waitFor(() => expect(approve).toHaveBeenCalledTimes(1));
    expect(server.held).toHaveLength(1);
  });

  it("is offered on Stripe's page when it cannot run here, also when no price can be read", async () => {
    approve.mockResolvedValue("unavailable");
    server.failing = [...PLAN_READS, "PreviewPlanChange"];
    await upgrade.confirm();
    await settle();
    expect(
      screen.getByRole("link", { name: "Approve payment" }),
    ).toHaveAttribute("href", "https://invoice.invalid/in_1");
    expect(pay()).toBeNull();
    await waitFor(() => expect(toasts()).toEqual([refreshToast]));
  });
});

describe("a Billing action that failed", () => {
  it.each(ACTIONS)("reports a refusal of $action once", async (each) => {
    await start(each);
    server.action = "refuse";
    await each.confirm();
    await settle();
    expect(toasts()).toEqual([REFUSED]);
    expect(server.sent).toEqual([each.sends]);
  });

  it.each(ACTIONS)(
    "reads the plan again after the answer to $action was lost",
    async (each) => {
      await start(each);
      server.action = "lose the answer";
      await each.confirm();
      await settle();
      expect(toasts()).toEqual([OFFLINE]);
      // A plan sheet comes back with a new price, or says that it is done.
      if (sheet()) await user.keyboard("{Escape}");
      await waitFor(() => each.shows());
      expect(server.sent).toEqual([each.sends]);
    },
  );

  it("offers no second payment until the plan was read again", async () => {
    await start(upgrade);
    server.action = "lose the answer";
    server.held = [];
    await upgrade.confirm();
    await waitFor(() => expect(server.held).toHaveLength(1));
    await settle();
    expect(pay()).toBeNull();
    expect(screen.queryByTestId("plan-card-ORGANIZATION")).toBeNull();

    server.held.shift()!();
    server.held = undefined;
    await settle();
    expect(sheet()).toHaveTextContent("You're already on this plan.");
    expect(pay()).toBeNull();
  });

  it("asks for the price again when the plan cannot be read either", async () => {
    await start(upgrade);
    server.action = "lose the answer";
    server.failing = [...PLAN_READS, "PreviewPlanChange"];
    await upgrade.confirm();
    await settle();
    expect(toasts()).toEqual([OFFLINE, refreshToast]);
    expect(pay()).toBeNull();

    server.failing = [];
    await user.click(
      within(sheet()!).getByRole("button", { name: "Try Again" }),
    );
    await settle();
    expect(sheet()).toHaveTextContent("You're already on this plan.");
    expect(server.sent).toEqual(["ChangePlan"]);
  });
});

it("a plan that could never be read offers Try Again in its place", async () => {
  server.failing = ["GetCurrentUser"];
  openBilling();
  await screen.findByText("Failed to load subscription status");
  expect(screen.queryByTestId("current-plan-banner")).toBeNull();

  server.failing = [];
  await user.click(button("Try Again"));
  await settle();
  expect(shownPlan()).toMatch(/^Growth \$959\.88/);
});
