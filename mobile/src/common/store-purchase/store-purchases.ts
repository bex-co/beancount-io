import { useEffect } from "react";
import { Platform } from "react-native";
import { type ApolloClient, makeVar, useApolloClient } from "@apollo/client";
import {
  createPurchaseFlow,
  endConnection,
  getAvailablePurchases,
  initConnection,
  type Purchase,
  type PurchaseConfirmation,
  purchaseErrorListener,
  type PurchaseFlow,
  requestPurchase,
  showInAppMessagesAndroid,
  subscriptionBillingIssueListener,
  syncIOS,
} from "expo-iap";
import {
  PLAN_QUERIES,
  refetchNamedQueries,
} from "@/common/apollo/refresh-named-queries";
import {
  ConfirmStorePurchaseDocument,
  StorePurchaseIdentityDocument,
} from "@/generated-graphql/graphql";
import {
  backendConfirmation,
  changeAtRenewalNotice,
  type CurrentStorePlan,
  failureCode,
  heldPlayPurchase,
  type PurchaseNotice,
  purchaseNotice,
  purchaseRequest,
  replacementMode,
  requestedPurchase,
  requestFailureNotice,
  restoreFailureNotice,
  restoreNotice,
} from "./purchase-rules";
import type { StorePlan, StorePlatform } from "./store-catalog";

interface StoreSession {
  flow: PurchaseFlow<Purchase>;
  client: ApolloClient<object>;
  /** Each refused purchase's owning account, by purchase id (D9). */
  owners: Map<string, string | null>;
  /** The backend's verdict on a purchase, past the flow's settled ones. */
  confirm: (purchase: Purchase) => Promise<PurchaseConfirmation>;
  /** Reads the plan's documents again. */
  refresh: () => void;
}

let active: StoreSession | null = null;

/**
 * Whether a purchase waits on the store: Ask to Buy, or a payment Google Play
 * has not taken. It grants nothing until the store completes it (D15), and
 * the plan sheet says so.
 */
export const waitingPurchaseVar = makeVar(false);

/**
 * Opens the store connection for a signed-in account and confirms every
 * purchase the store delivers through `confirmStorePurchase`, finishing it
 * only after the backend's verdict allows (ADR 001 D7). It first confirms the
 * transactions an earlier launch left unfinished: one bought while the app
 * was killed, or one the backend could not take then. Returns the stop.
 */
function startStorePurchases(client: ApolloClient<object>): () => void {
  const owners = new Map<string, string | null>();
  const confirm = backendConfirmation(async (input) => {
    // The client speaks for whoever is signed in now. Rejecting leaves the
    // transaction unfinished, for the next session to confirm.
    if (active !== session) throw new Error("The store session has ended");
    const { data } = await client.mutate({
      mutation: ConfirmStorePurchaseDocument,
      variables: { input },
      fetchPolicy: "no-cache",
    });
    if (!data) throw new Error("confirmStorePurchase returned nothing");
    return data.confirmStorePurchase;
  }, owners);
  let flow: PurchaseFlow<Purchase>;
  try {
    flow = createPurchaseFlow({
      // Every plan is a subscription.
      isConsumable: () => false,
      confirmWithBackend: confirm,
    });
  } catch {
    // A build without the store module sells nothing and has nothing to confirm.
    return () => undefined;
  }
  // The plan and every limit change at once (D15); only the plan's documents
  // show them.
  const refresh = () => {
    void refetchNamedQueries(client, PLAN_QUERIES);
  };
  const unsubscribe = flow.subscribe(({ status }) => {
    if (status.status === "store_pending") {
      waitingPurchaseVar(true);
      return;
    }
    if (status.status === "entitled") {
      waitingPurchaseVar(false);
      refresh();
    }
  });
  // The stores show their own billing-issue and price-increase messages
  // (D15.7): StoreKit shows Apple's, and the session asks Play for its
  // in-app messages below. A billing issue changes the plan's status, so the
  // plan screen reads it again.
  let billingIssues: { remove: () => void } | null = null;
  try {
    billingIssues = subscriptionBillingIssueListener(refresh);
  } catch {
    // No store module: no messages either.
  }
  const session: StoreSession = { flow, client, owners, confirm, refresh };
  active = session;
  (async () => {
    try {
      await initConnection();
      await flow.recoverPurchases();
      if (Platform.OS === "android") {
        const shown = await showInAppMessagesAndroid();
        // The user fixed the payment in Play's message.
        if (shown.responseCode === "subscription-status-updated") refresh();
      }
    } catch {
      // Offline, or no store on this device: the next launch tries again.
    }
  })();
  return () => {
    unsubscribe();
    billingIssues?.remove();
    flow.dispose();
    if (active === session) active = null;
    waitingPurchaseVar(false);
    endConnection().catch(() => undefined);
  };
}

/**
 * Runs the store purchase flow while an account of the official server is
 * signed in (`key` names it), and restarts it for the next account, whose
 * session must confirm its own purchases.
 */
export function useStorePurchases(key: string | null): void {
  const client = useApolloClient();
  useEffect(() => {
    if (!key) return undefined;
    return startStorePurchases(client);
  }, [client, key]);
}

/**
 * The notice for the account that asked: null once its session has ended, as
 * the next account on screen did not start the purchase.
 */
async function noticeInSession(
  session: StoreSession,
  notice: Promise<PurchaseNotice | null>,
): Promise<PurchaseNotice | null> {
  const settled = await notice;
  return active === session ? settled : null;
}

/** How long a Play request that returned no purchase waits for its error. */
const PLAY_ERROR_GRACE_MS = 500;

interface PlanOrder {
  platform: StorePlatform;
  plan: StorePlan;
  offerToken: string | null;
  current: CurrentStorePlan | null;
}

/**
 * Buys a plan, or changes to it from the plan this app's store bills
 * (`current`), and returns what to tell the user; null when there is nothing
 * to say, as after a cancel or a sign-out. The purchase is confirmed with the
 * backend and finished only after it accepts it (D7).
 */
export async function buyStorePlan(
  order: PlanOrder,
): Promise<PurchaseNotice | null> {
  const session = active;
  if (!session) return requestFailureNotice("not-prepared");
  return noticeInSession(session, orderPlan(session, order));
}

async function orderPlan(
  session: StoreSession,
  { platform, plan, offerToken, current }: PlanOrder,
): Promise<PurchaseNotice | null> {
  let playError: string | null = null;
  // Play reports some request failures only through its error listener.
  const errors =
    platform === "android"
      ? purchaseErrorListener((error) => {
          playError = error.code ?? null;
        })
      : null;
  try {
    await initConnection();
    if (active !== session) return null;
    const { data } = await session.client.query({
      query: StorePurchaseIdentityDocument,
      fetchPolicy: "network-only",
    });
    let replacing = null;
    if (platform === "android" && current) {
      const held = heldPlayPurchase(
        await getAvailablePurchases(),
        current.productId,
      );
      if (!held?.purchaseToken) {
        return { key: "planChangeOtherGoogleAccount", type: "error" };
      }
      replacing = {
        purchaseToken: held.purchaseToken,
        productId: current.productId,
        mode: replacementMode(current, plan),
      };
    }
    if (active !== session) return null;
    const result = await requestPurchase(
      purchaseRequest({
        platform,
        plan,
        identity: data.storeBillingIdentity,
        offerToken,
        replacing,
      }),
    );
    const purchase = requestedPurchase(
      result,
      platform === "ios" ? plan.appStoreId : plan.playId,
    );
    if (!purchase) {
      if (platform === "ios") return null;
      await new Promise((resolve) => setTimeout(resolve, PLAY_ERROR_GRACE_MS));
      return playError ? requestFailureNotice(playError) : null;
    }
    if (platform === "ios" && purchase.productId !== plan.appStoreId) {
      return await confirmChangeAtRenewal(session, purchase);
    }
    const status = await session.flow.processPurchase(purchase);
    return purchaseNotice(status, session.owners.get(purchase.id) ?? null);
  } catch (error) {
    return requestFailureNotice(failureCode(error));
  } finally {
    errors?.remove();
  }
}

/**
 * A move down the App Store's order applies at the next renewal (D6), and
 * StoreKit answers it with the transaction of the plan that runs until then,
 * which this session may have confirmed already: the flow would answer from
 * that and send the backend nothing. Confirming it again lets the backend read
 * Apple's renewal information and record the change, and the plan's documents
 * then show it at once (w7/m9/t013). Apple has scheduled the change whatever
 * the backend answers.
 */
async function confirmChangeAtRenewal(
  session: StoreSession,
  purchase: Purchase,
): Promise<PurchaseNotice> {
  let confirmation: PurchaseConfirmation | null;
  try {
    confirmation = await session.confirm(purchase);
  } catch {
    // Apple's notification brings the change to the backend instead.
    confirmation = null;
  }
  session.refresh();
  return changeAtRenewalNotice(
    confirmation,
    session.owners.get(purchase.id) ?? null,
  );
}

/**
 * Restore Purchases (D9): sends every purchase the store holds for this device's
 * store account to `confirmStorePurchase` again, finished ones included, so a
 * plan bought on another device or before a reinstall reaches this account. On
 * iOS it first syncs with the App Store, which may ask the user to sign in.
 */
export async function restoreStorePurchases(
  platform: StorePlatform,
): Promise<PurchaseNotice | null> {
  const session = active;
  if (!session) return restoreFailureNotice("not-prepared");
  return noticeInSession(session, restorePurchases(session, platform));
}

async function restorePurchases(
  session: StoreSession,
  platform: StorePlatform,
): Promise<PurchaseNotice | null> {
  try {
    await initConnection();
    if (platform === "ios") await syncIOS();
    const outcomes = await session.flow.recoverPurchases({
      includeFinished: true,
    });
    return restoreNotice(outcomes, session.owners);
  } catch (error) {
    return restoreFailureNotice(failureCode(error));
  }
}
