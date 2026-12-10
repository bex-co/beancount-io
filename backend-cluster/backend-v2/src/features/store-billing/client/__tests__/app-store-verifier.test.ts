import { StoreEnvironment } from "../../data/store-subscription-model";
import { APP_STORE_APP_APPLE_ID } from "../../service/store-catalog";
import { AppStoreVerificationError } from "../app-store-verifier";
import {
  aRenewalInfo,
  aTransaction,
  testChain,
  testVerifier,
} from "./app-store-test-chain";

const chain = testChain();
const verifier = testVerifier(chain);

const notification = (data: Record<string, unknown>) => ({
  notificationType: "DID_RENEW",
  notificationUUID: "00000000-0000-4000-8000-0000000000b1",
  version: "2.0",
  signedDate: aTransaction().signedDate,
  data: {
    bundleId: "io.beancount.ios",
    environment: "Sandbox",
    signedTransactionInfo: chain.sign(aTransaction()),
    status: 1,
    ...data,
  },
});

const refused = { name: "AppStoreVerificationError", retryable: false };

describe("AppStoreVerifier (ADR 001 D7, D8)", () => {
  it("accepts the recorded sandbox purchase and reports its environment", async () => {
    const verified = await verifier.transaction(chain.sign(aTransaction()));

    expect(verified.environment).toBe(StoreEnvironment.SANDBOX);
    expect(verified.payload).toEqual(aTransaction());
  });

  it("accepts a production purchase as production", async () => {
    const verified = await verifier.transaction(
      chain.sign(aTransaction({ environment: "Production" })),
    );

    expect(verified.environment).toBe(StoreEnvironment.PRODUCTION);
  });

  it.each([
    ["another app's bundle", { bundleId: "com.example.other" }],
    ["Xcode's local StoreKit testing", { environment: "Xcode" }],
    ["StoreKit's local testing", { environment: "LocalTesting" }],
  ])("refuses %s", async (_case, overrides) => {
    await expect(
      verifier.transaction(chain.sign(aTransaction(overrides))),
    ).rejects.toMatchObject(refused);
  });

  it("refuses data signed by a chain that does not end in the trusted root", async () => {
    const forged = testChain().sign(aTransaction());

    await expect(verifier.transaction(forged)).rejects.toMatchObject(refused);
  });

  it("refuses a chain whose intermediate is not Apple's", async () => {
    const lookalike = testChain({ plainIntermediate: true });

    await expect(
      testVerifier(lookalike).transaction(lookalike.sign(aTransaction())),
    ).rejects.toMatchObject(refused);
  });

  it("refuses a payload changed after signing", async () => {
    const [header, , signature] = chain.sign(aTransaction()).split(".");
    const edited = Buffer.from(
      JSON.stringify(aTransaction({ productId: "io.beancount.growth.yearly" })),
    ).toString("base64url");

    await expect(
      verifier.transaction(`${header}.${edited}.${signature}`),
    ).rejects.toMatchObject(refused);
  });

  it("refuses an unsigned token", async () => {
    const unsigned = `${Buffer.from(JSON.stringify({ alg: "none" })).toString(
      "base64url",
    )}.${Buffer.from(JSON.stringify(aTransaction())).toString("base64url")}.`;

    await expect(verifier.transaction(unsigned)).rejects.toBeInstanceOf(
      AppStoreVerificationError,
    );
  });

  it("verifies renewal info only in the environment it names", async () => {
    const signed = chain.sign(aRenewalInfo());

    await expect(
      verifier.renewalInfo(signed, StoreEnvironment.SANDBOX),
    ).resolves.toMatchObject({ autoRenewStatus: 1 });
    await expect(
      verifier.renewalInfo(signed, StoreEnvironment.PRODUCTION),
    ).rejects.toMatchObject(refused);
  });

  it("accepts a sandbox notification for this app", async () => {
    const verified = await verifier.notification(chain.sign(notification({})));

    expect(verified.environment).toBe(StoreEnvironment.SANDBOX);
    expect(verified.payload.notificationType).toBe("DID_RENEW");
  });

  it("requires a production notification to name this app's Apple ID", async () => {
    const production = { environment: "Production" };

    await expect(
      verifier.notification(chain.sign(notification(production))),
    ).rejects.toMatchObject(refused);
    await expect(
      verifier.notification(
        chain.sign(
          notification({ ...production, appAppleId: APP_STORE_APP_APPLE_ID }),
        ),
      ),
    ).resolves.toMatchObject({ environment: StoreEnvironment.PRODUCTION });
  });
});
