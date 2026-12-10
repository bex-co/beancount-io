import {
  AUTHORIZATION_ACTIONS,
  type AuthorizationAction,
} from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { ErrorCategory } from "@/shared/errors";
import {
  aTransaction,
  testChain,
  testVerifier,
} from "../../client/__tests__/app-store-test-chain";
import { StoreProvider } from "../../data/store-subscription-model";
import type { StoreBillingService } from "../store-billing-service";
import {
  inMemoryStoreBilling,
  storeBillingService,
} from "./in-memory-store-billing";

const identity = (userId: string): Identity => ({
  userId,
  method: "session",
  scopes: new Set(),
});

const service = (models = inMemoryStoreBilling().models) =>
  storeBillingService(models, {
    appStore: { verifier: {} as never, reader: null },
    now: new Date(0),
  });

describe("storeBillingIdentity (ADR 001 D4, D13)", () => {
  it("returns the same identifiers on every read", async () => {
    const billing = service();
    const first = await billing.storeBillingIdentity(identity("usr_alice"));

    await expect(
      billing.storeBillingIdentity(identity("usr_alice")),
    ).resolves.toEqual(first);
  });

  it("gives each account its own identifiers", async () => {
    const billing = service();

    await expect(
      billing.storeBillingIdentity(identity("usr_bob")),
    ).resolves.not.toEqual(
      await billing.storeBillingIdentity(identity("usr_alice")),
    );
  });

  it("exposes the two identifiers and nothing else of the row", async () => {
    await expect(
      service().storeBillingIdentity(identity("usr_alice")),
    ).resolves.toEqual({
      appleAppAccountToken: "00000000-0000-4000-8000-000000000100",
      googleObfuscatedAccountId: "google-usr_alice",
    });
  });

  it("creates nothing for a credential that may not read billing", async () => {
    const { models } = inMemoryStoreBilling();
    const findOrCreate = jest.spyOn(models.billingIdentity, "findOrCreate");

    await expect(
      service(models).storeBillingIdentity({
        ...identity("usr_alice"),
        method: "apikey",
      }),
    ).rejects.toMatchObject({ category: ErrorCategory.FORBIDDEN });
    expect(findOrCreate).not.toHaveBeenCalled();
  });
});

describe("StoreBillingService authorization boundary (ADR 001 D13)", () => {
  const chain = testChain();
  const STORE_CASES: {
    action: AuthorizationAction;
    call: (service: StoreBillingService, caller: Identity) => Promise<unknown>;
  }[] = [
    {
      action: AUTHORIZATION_ACTIONS.USER_BILLING_STORE_IDENTITY_READ,
      call: (service, caller) => service.storeBillingIdentity(caller),
    },
    {
      action: AUTHORIZATION_ACTIONS.USER_BILLING_STORE_PURCHASE_CONFIRM,
      call: (service, caller) =>
        service.confirmStorePurchase(caller, {
          provider: StoreProvider.APP_STORE,
          signedTransaction: chain.sign(aTransaction()),
        }),
    },
  ];

  it.each(STORE_CASES)(
    "asks the PDP for $action on the caller's own account before any read",
    async ({ action, call }) => {
      const store = inMemoryStoreBilling();
      const verifier = testVerifier(chain);
      const verify = jest.spyOn(verifier, "transaction");
      const findOrCreate = jest.spyOn(
        store.models.billingIdentity,
        "findOrCreate",
      );
      const authorizeOrThrow = jest.fn(async () => {
        throw new Error("denied");
      });
      const service = storeBillingService(store.models, {
        appStore: { verifier, reader: null },
        now: new Date(aTransaction().purchaseDate),
        authorization: { authorizeOrThrow } as never,
      });

      await expect(call(service, identity("usr_alice"))).rejects.toThrow(
        "denied",
      );
      expect(authorizeOrThrow).toHaveBeenCalledWith({
        principal: identity("usr_alice"),
        action,
        resource: "user:usr_alice",
      });
      expect(verify).not.toHaveBeenCalled();
      expect(findOrCreate).not.toHaveBeenCalled();
      expect(store.rows).toEqual([]);
    },
  );

  it("covers every store billing action in the registry", () => {
    // The Stripe boundary test covers the rest of `user.billing.*`.
    const registered = Object.values(AUTHORIZATION_ACTIONS).filter((action) =>
      action.startsWith("user.billing.store_"),
    );
    expect(STORE_CASES.map(({ action }) => action).sort()).toEqual(
      [...registered].sort(),
    );
  });
});
