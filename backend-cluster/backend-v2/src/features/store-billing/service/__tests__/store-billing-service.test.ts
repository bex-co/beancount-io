import type { Identity } from "@/server/api/identity";
import { ErrorCategory } from "@/shared/errors";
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
