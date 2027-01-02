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
import { track } from "@/common/analytics";
import en from "@/i18n/locales/en";
import { SubscriptionSection } from "../subscription-section";
import { cyclePrice, planForPrice } from "../stripe-config";
import {
  MOCK_TIER_QUOTAS,
  mockActiveSubscriptionData,
  mockNoSubscriptionData,
  pageOpenedBy,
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
const CHECKOUT = "https://checkout.invalid/cs_1";
const PORTAL = "https://portal.invalid/bps_1";
const INVOICE = "https://invoice.invalid/in_1";
const inHours = (hours: number) =>
  new Date(Date.now() + hours * 3_600_000).toISOString();

const PLAN_READS = [
  "GetCurrentUser",
  "GetBillingPlan",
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
  /** The account has no plan yet, so choosing one goes to Checkout. */
  free: false,
  /** Reads that lose the connection. */
  failing: [] as readonly Read[],
  /** While set, a read of the subscription and a new session wait here. */
  held: undefined as (() => void)[] | undefined,
  /** What the next action does instead of answering. */
  action: undefined as "refuse" | "lose the answer" | undefined,
  /** The bank wants to approve the payment first. */
  bankAsks: false,
  /** The change that waits for the bank, and when Stripe drops it. */
  waiting: null as null | { priceId: string; expiresAt: string },
  /** The bank does not pay. */
  declined: false,
  /** Every action the page sent. */
  sent: [] as string[],
};

const tierOf = (priceId: string) =>
  planForPrice(priceId)!.tier.toUpperCase() as "GROWTH";

function subscriptionStatus() {
  if (server.free) return mockNoSubscriptionData;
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
  const { waiting } = server;
  subscription.heldChange =
    waiting && waiting.priceId !== priceId
      ? {
          __typename: "HeldPlanChange",
          ...waiting,
          amountDue: 380_000,
          currency: "usd",
          hostedInvoiceUrl: INVOICE,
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
      ...(server.free && {
        kind: "NEW",
        effect: "CHECKOUT",
        currentPriceId: null,
        prorationDate: null,
      }),
    },
  };
}

function changePlan(priceId: string) {
  const now = priceId !== PREMIUM;
  if (server.bankAsks) server.waiting = { priceId, expiresAt: inHours(23) };
  if (!server.bankAsks && !server.declined) {
    if (now) server.account = { ...account, priceId };
    else server.account = { ...server.account, scheduled: priceId };
  }
  return {
    changePlan: {
      status: server.declined
        ? "FAILED"
        : server.bankAsks
          ? "REQUIRES_ACTION"
          : now
            ? "ACTIVE"
            : "SCHEDULED",
      kind: now ? "UPGRADE" : "DOWNGRADE",
      refusal: null,
      message: null,
      clientSecret: server.bankAsks ? "pi_1_secret_1" : null,
      hostedInvoiceUrl: server.bankAsks ? INVOICE : null,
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
  GetBillingPlan: subscriptionStatus,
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
      tier: server.free ? "FREE" : tierOf(server.account.priceId),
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
  CreateSubscriptionSession: () => ({
    createSubscriptionSession: {
      success: true,
      message: null,
      sessionId: "cs_1",
      sessionUrl: CHECKOUT,
    },
  }),
  CreateStripePortalSession: () => ({
    createStripePortalSession: {
      success: true,
      message: null,
      sessionId: null,
      sessionUrl: PORTAL,
    },
  }),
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
        if (server.held && operationName === "GetBillingPlan")
          server.held.push(respond);
        else later(respond);
        return;
      }
      server.sent.push(operationName);
      const { held } = server;
      const soon =
        held && operationName.endsWith("Session")
          ? (respond: () => void) => void held.push(respond)
          : later;
      soon(() => {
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
/** The way to Stripe's page, while the bank's approval is outstanding. */
const approval = () =>
  screen.queryByRole("button", { name: "Approve payment" });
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
    free: false,
    failing: [],
    held: undefined,
    action: undefined,
    bankAsks: false,
    waiting: null,
    declined: false,
    sent: [],
  });
  approve.mockReset();
  vi.mocked(track).mockClear();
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
    server.failing = ["GetBillingPlan"];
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
    expect(pageOpenedBy(approval()!)).toBe(INVOICE);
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

describe("while a change is being sent", () => {
  const press = (name: string) => () =>
    fireEvent.click(within(sheet()!).getByRole("button", { name }));

  it.each([
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["a click outside", () => fireEvent.pointerDown(document.body)],
    ["Close", press(text("common.closeDialog"))],
    ["Not now", press(text("userSettings.planChangeNotNow"))],
  ])(
    "%s does not close the sheet, which then asks for the bank's approval",
    async (_way, leave) => {
      await start(upgrade);
      server.bankAsks = true;
      approve.mockResolvedValue("unavailable");
      fireEvent.click(pay()!);
      leave();
      await settle();
      expect(pageOpenedBy(approval()!)).toBe(INVOICE);

      // Afterwards the sheet closes as ever.
      fireEvent.keyDown(document, { key: "Escape" });
      expect(sheet()).toBeNull();
    },
  );

  it("a change for later keeps its sheet too", async () => {
    await start(ACTIONS[1]);
    button("Schedule downgrade").focus();
    fireEvent.click(button("Schedule downgrade"));
    expect(button(/^Keep /)).toBeDisabled();
    // Tab would leave a dialog that has nothing left to focus.
    expect(sheet()).toHaveFocus();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(sheet()).toBeInTheDocument();
    await settle();
    expect(sheet()).toBeNull();
    expect(toasts()).toEqual([ACTIONS[1].done]);
  });

  it("choosing another plan does not lose the approval", async () => {
    await start(upgrade);
    server.bankAsks = true;
    let answer: (approval: string) => void = () => {};
    approve.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await upgrade.confirm();
    await settle();
    // The sheet has stepped aside for the bank, so the page is within reach.
    fireEvent.click(planCard("PREMIUM", "Downgrade"));
    fireEvent.click(button("Cancel Subscription"));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    answer("unavailable");
    await settle();
    expect(approval()).toBeInTheDocument();
  });
});

describe("on the way to Checkout", () => {
  const checkout: Action = {
    ...upgrade,
    open: () => user.click(planCard("PREMIUM", "Upgrade")),
  };
  const proceed = () =>
    screen.getByRole("button", {
      name: text("userSettings.planChangeContinueToCheckout"),
    });
  const press = (name: string) => () =>
    fireEvent.click(within(sheet()!).getByRole("button", { name }));
  const WAYS_OUT: [way: string, leave: () => void][] = [
    ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
    ["a click outside", () => fireEvent.pointerDown(document.body)],
    ["Close", press(text("common.closeDialog"))],
    ["Not now", press(text("userSettings.planChangeNotNow"))],
  ];
  /** Where the browser is heading. The page is never left here. */
  const heading = () => window.location.href;
  let page: ReturnType<typeof openBilling>;

  beforeEach(async () => {
    vi.stubGlobal("location", { href: "", origin: "http://localhost" });
    vi.stubGlobal("stop", () => (window.location.href = ""));
    server.free = true;
    page = await start(checkout);
    proceed().focus();
  });

  it.each(WAYS_OUT)(
    "%s does not close the sheet while the session is created",
    async (_way, leave) => {
      server.held = [];
      fireEvent.click(proceed());
      await settle();
      leave();
      expect(sheet()).toBeInTheDocument();
      // Tab would leave a dialog that has nothing left to focus.
      expect(sheet()).toHaveFocus();
      act(server.held[0]);
      await settle();
      expect(heading()).toBe(CHECKOUT);
      expect(server.sent).toEqual(["CreateSubscriptionSession"]);
    },
  );

  it.each(WAYS_OUT)(
    "%s stops the browser while the payment page has not come up",
    async (_way, leave) => {
      fireEvent.click(proceed());
      await settle();
      expect(heading()).toBe(CHECKOUT);
      leave();
      expect(sheet()).toBeNull();
      expect(heading()).toBe("");
    },
  );

  it("a reader who has left Billing is not taken to the payment page", async () => {
    fireEvent.click(proceed());
    page.unmount();
    await settle();
    expect(server.sent).toEqual(["CreateSubscriptionSession"]);
    expect(heading()).toBe("");
  });

  it.each([
    ["refuse", REFUSED],
    ["lose the answer", OFFLINE],
  ] as const)(
    "a session that could not be created keeps the sheet and says so (%s)",
    async (action, message) => {
      server.action = action;
      fireEvent.click(proceed());
      await settle();
      expect(toasts()).toEqual([message]);
      expect(heading()).toBe("");
      expect(proceed()).toHaveFocus();

      server.action = undefined;
      fireEvent.click(proceed());
      await settle();
      expect(heading()).toBe(CHECKOUT);
    },
  );
});

describe("on the way to Stripe's portal", () => {
  /** Where the browser is heading. The page is never left here. */
  const heading = () => window.location.href;
  const FAILURES = [
    ["refuse", REFUSED],
    ["lose the answer", OFFLINE],
  ] as const;

  beforeEach(() => {
    vi.stubGlobal("location", { href: "", origin: "http://localhost" });
    vi.stubGlobal("stop", () => (window.location.href = ""));
  });

  describe("from Manage Billing", () => {
    let page: ReturnType<typeof openBilling>;
    beforeEach(async () => {
      page = await start({ ...upgrade, open: undefined });
      fireEvent.click(button("Manage Billing"));
    });

    it("a reader who waits is taken there", async () => {
      await settle();
      expect(heading()).toBe(PORTAL);
      expect(server.sent).toEqual(["CreateStripePortalSession"]);
    });

    it("a reader who has left Billing is not", async () => {
      page.unmount();
      await settle();
      expect(heading()).toBe("");
      expect(server.sent).toEqual(["CreateStripePortalSession"]);
    });

    it.each(FAILURES)(
      "a reader who has left still hears, once, that it failed (%s)",
      async (action, message) => {
        server.action = action;
        page.unmount();
        await settle();
        expect(toasts()).toEqual([message]);
        expect(heading()).toBe("");
      },
    );
  });

  describe("from Use another card", () => {
    const another = () => button(text("userSettings.planChangeUseAnotherCard"));
    const WAYS_OUT: [way: string, leave: () => void][] = [
      ["Escape", () => fireEvent.keyDown(document, { key: "Escape" })],
      ["a click outside", () => fireEvent.pointerDown(document.body)],
      ["Close", () => fireEvent.click(button(text("common.closeDialog")))],
    ];

    beforeEach(async () => {
      await start(upgrade);
      server.declined = true;
      await upgrade.confirm();
      await settle();
      server.sent = [];
      another().focus();
    });

    it.each(WAYS_OUT)(
      "%s does not close the sheet while the session is created",
      async (_way, leave) => {
        server.held = [];
        fireEvent.click(another());
        await settle();
        leave();
        expect(sheet()).toBeInTheDocument();
        // Tab would leave a dialog that has nothing left to focus.
        expect(sheet()).toHaveFocus();
        act(server.held[0]);
        await settle();
        expect(heading()).toBe(PORTAL);
        expect(server.sent).toEqual(["CreateStripePortalSession"]);
      },
    );

    it.each(WAYS_OUT)(
      "%s stops the browser while the portal has not come up",
      async (_way, leave) => {
        fireEvent.click(another());
        await settle();
        expect(heading()).toBe(PORTAL);
        leave();
        expect(sheet()).toBeNull();
        expect(heading()).toBe("");
      },
    );

    it.each(FAILURES)(
      "a session that could not be created keeps the sheet and says so (%s)",
      async (action, message) => {
        server.action = action;
        fireEvent.click(another());
        await settle();
        expect(toasts()).toEqual([message]);
        expect(heading()).toBe("");
        expect(another()).toHaveFocus();

        server.action = undefined;
        fireEvent.click(another());
        await settle();
        expect(heading()).toBe(PORTAL);
      },
    );
  });
});

describe("Refresh, after the bank's approval was asked for on Stripe's page", () => {
  const refresh = async () => {
    await user.click(
      within(sheet()!).getByRole("button", {
        name: text("userSettings.refresh"),
      }),
    );
    await settle();
  };
  const approveThere = () => {
    server.account = { ...account, priceId: ORGANIZATION };
  };

  beforeEach(async () => {
    await start(upgrade);
    server.bankAsks = true;
    approve.mockResolvedValue("unavailable");
    await upgrade.confirm();
    await settle();
    expect(approval()).toBeInTheDocument();
    await waitFor(() => expect(toasts()).toEqual([]));
  });

  it("announces the change and shows the new plan, with its AI allowance", async () => {
    const usage = vi.spyOn(reads, "GetAiCfoUsage").mockReturnValue({
      aiCfoUsage: { aiCfoTokensUsed: 5, aiCfoTokensMax: 7_000_000 },
    });
    approveThere();
    await refresh();
    usage.mockRestore();
    expect(sheet()).toBeNull();
    expect(toasts()).toEqual([upgrade.done]);
    upgrade.shows();
    expect(document.body).toHaveTextContent("7,000,000");
    expect(server.sent).toEqual(["ChangePlan"]);
    expect(
      vi
        .mocked(track)
        .mock.calls.filter(([event]) => event === "payment_action_completed"),
    ).toEqual([
      [
        "payment_action_completed",
        expect.objectContaining({
          from: "growth_yearly",
          to: "organization_yearly",
        }),
      ],
    ]);
  });

  it("goes on asking while the payment is open", async () => {
    await refresh();
    expect(approval()).toBeInTheDocument();
    expect(toasts()).toEqual([]);

    approveThere();
    await refresh();
    expect(sheet()).toBeNull();
    expect(toasts()).toEqual([upgrade.done]);
  });

  it("goes on asking until the plan could be read", async () => {
    approveThere();
    server.failing = PLAN_READS;
    await refresh();
    expect(approval()).toBeInTheDocument();
    expect(toasts()).toEqual([refreshToast]);

    server.failing = [];
    await tryAgain();
    expect(sheet()).toBeNull();
    upgrade.shows();
    await waitFor(() => expect(toasts()).toEqual([upgrade.done]));
  });
});

describe("a change that waits for the bank, on Billing itself", () => {
  const panel = () =>
    screen.queryByRole("region", { name: "Change to Organization · Yearly" });
  const refresh = () =>
    within(panel()!).getByRole("button", { name: "Refresh" });
  const title = () => screen.getByRole("heading", { name: "Subscription" });
  const purchases = () =>
    vi.mocked(track).mock.calls.filter(([event]) => event === "purchase");
  const approveThere = () => {
    server.account = { ...account, priceId: ORGANIZATION };
  };
  const open = async (expiresAt = inHours(20)) => {
    server.waiting = { priceId: ORGANIZATION, expiresAt };
    return start({ ...upgrade, open: undefined });
  };

  it("is there when Billing is opened again, until the bank has approved", async () => {
    const expiresAt = inHours(20);
    await open(expiresAt);
    const by = new Intl.DateTimeFormat("en", {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(new Date(expiresAt));
    expect(panel()).toHaveTextContent(
      `Approve $3,800.00 by ${by}, or your plan stays as it is.`,
    );
    expect(pageOpenedBy(approval()!)).toBe(INVOICE);
    expect(shownPlan()).toMatch(/^Growth/);

    await user.click(refresh());
    await settle();
    expect(panel()).toBeInTheDocument();
    expect(refresh()).toHaveFocus();
    expect(toasts()).toEqual([]);

    approveThere();
    await user.click(refresh());
    await settle();
    expect(panel()).toBeNull();
    expect(title()).toHaveFocus();
    expect(toasts()).toEqual([upgrade.done]);
    upgrade.shows();
    expect(server.sent).toEqual([]);
  });

  it("is there once the sheet that asked for the approval is closed", async () => {
    await start(upgrade);
    server.bankAsks = true;
    approve.mockResolvedValue("unavailable");
    await upgrade.confirm();
    await settle();
    // The sheet asks for it while it is open.
    expect(screen.queryByTestId("held-change-panel")).toBeNull();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(sheet()).toBeNull();
    expect(pageOpenedBy(approval()!)).toBe(INVOICE);
  });

  it("counts the invoice that the approved payment paid, once", async () => {
    await open();
    const { GetBillingPlan } = reads;
    const paid = vi.spyOn(reads, "GetBillingPlan").mockImplementation((v) => {
      const data = GetBillingPlan(v) as typeof mockActiveSubscriptionData;
      data.subscriptionStatus.subscriptions[0].latestInvoice = {
        __typename: "SubscriptionInvoice",
        id: "in_held",
        amountPaid: 380_000,
        currency: "usd",
        billingReason: "subscription_update",
        created: inHours(-1),
      };
      return data;
    });
    approveThere();
    await user.click(refresh());
    await settle();
    paid.mockRestore();
    expect(purchases()).toEqual([
      [
        "purchase",
        expect.objectContaining({ transaction_id: "in_held", value: 3800 }),
      ],
    ]);
  });

  it("goes without a word when it was declined or dropped", async () => {
    await open();
    server.waiting = null;
    await user.click(refresh());
    await settle();
    expect(panel()).toBeNull();
    expect(title()).toHaveFocus();
    expect(toasts()).toEqual([]);
    expect(shownPlan()).toMatch(/^Growth/);
  });

  it("stays while the plan cannot be read, and is announced by the read that finds it approved", async () => {
    await open();
    approveThere();
    server.failing = PLAN_READS;
    await user.click(refresh());
    await settle();
    expect(approval()).toBeInTheDocument();
    expect(toasts()).toEqual([refreshToast]);

    server.failing = [];
    await tryAgain();
    expect(panel()).toBeNull();
    upgrade.shows();
    await waitFor(() => expect(toasts()).toEqual([upgrade.done]));
  });

  // The page reads the plan a minute after the change has expired.
  const aboutToBeRead = () => new Date(Date.now() - 59_700).toISOString();

  it("goes by itself once it has expired", async () => {
    await open(aboutToBeRead());
    expect(panel()).toBeInTheDocument();
    server.waiting = null;
    await waitFor(() => expect(panel()).toBeNull());
    await settle();
    expect(panel()).toBeNull();
    expect(toasts()).toEqual([]);
  });

  it("is read once more, not over and over, when the reader's clock is fast", async () => {
    await open(aboutToBeRead());
    const read = vi.spyOn(reads, "GetBillingPlan");
    await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
    await settle();
    await act(() => new Promise((done) => setTimeout(done, 100)));
    expect(panel()).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(1);
    read.mockRestore();
  });

  it("does not ask for a payment that was approved in place, when the plan cannot be read again", async () => {
    await start(upgrade);
    server.bankAsks = true;
    approve.mockImplementation(async () => {
      // The read after the change has named it by now.
      await new Promise((done) => setTimeout(done, 50));
      server.failing = PLAN_READS;
      return "approved";
    });
    await upgrade.confirm();
    await waitFor(() => expect(toasts()).toEqual([upgrade.done, refreshToast]));
    await settle();
    expect(shownPlan()).toMatch(/\$959\.88/);
    expect(screen.queryByTestId("held-change-panel")).toBeNull();

    approveThere();
    server.failing = [];
    await tryAgain();
    upgrade.shows();
    await waitFor(() => expect(toasts()).toEqual([upgrade.done]));
  });

  it("offers Refresh alone when Stripe gave no page", async () => {
    await open();
    const { GetBillingPlan } = reads;
    const bare = vi.spyOn(reads, "GetBillingPlan").mockImplementation((v) => {
      const data = GetBillingPlan(v) as typeof mockActiveSubscriptionData;
      data.subscriptionStatus.subscriptions[0].heldChange!.hostedInvoiceUrl =
        null;
      return data;
    });
    await user.click(refresh());
    await settle();
    bare.mockRestore();
    expect(panel()).toHaveTextContent("Your bank needs to approve");
    expect(approval()).toBeNull();
    expect(refresh()).toBeEnabled();
  });
});

describe("keyboard focus after Keep current", () => {
  const keep = ACTIONS[2];
  const title = () => screen.getByRole("heading", { name: "Subscription" });

  it("moves to the section's title when the button is gone", async () => {
    await start(keep);
    await keep.confirm();
    await settle();
    keep.shows();
    expect(title()).toHaveFocus();
  });

  it("returns to the button when the change stays scheduled", async () => {
    await start(keep);
    server.action = "refuse";
    await keep.confirm();
    await settle();
    expect(button("Keep current")).toHaveFocus();
  });

  it("stays where the reader has moved it meanwhile", async () => {
    await start(keep);
    const elsewhere = document.body.appendChild(
      document.createElement("button"),
    );
    fireEvent.click(button("Keep current"));
    elsewhere.focus();
    await settle();
    expect(elsewhere).toHaveFocus();
    elsewhere.remove();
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
