import { readFileSync } from "node:fs";
import { StoreEnvironment } from "../../data/store-subscription-model";
import {
  APP_STORE_APP_APPLE_ID,
  APP_STORE_BUNDLE_ID,
} from "../../service/store-catalog";
import { APPLE_ROOT_CA_G3 } from "../apple-root-certificates";
import { AppStoreVerifier } from "../app-store-verifier";
import { aTransaction } from "./app-store-test-chain";

/**
 * Opt-in: a real Apple-signed sandbox purchase, verified against Apple Root
 * CA - G3 exactly as production verifies it, revocation check included. A real
 * transaction identifies a purchase, so it never enters the repository: set
 * APP_STORE_SANDBOX_TRANSACTION to the path of a file holding one (StoreKit's
 * jwsRepresentation) to run this. Skipped otherwise, as in CI.
 *
 * Only non-identifying fields are compared, so a failure prints nothing
 * private.
 */
const evidence = process.env.APP_STORE_SANDBOX_TRANSACTION ?? "";
const withEvidence = evidence ? describe : describe.skip;

withEvidence("a real App Store sandbox purchase (opt-in)", () => {
  it.each([false, true])(
    "verifies against Apple's root (online checks: %s)",
    async (onlineChecks) => {
      const verifier = new AppStoreVerifier({
        rootCertificates: [APPLE_ROOT_CA_G3],
        bundleId: APP_STORE_BUNDLE_ID,
        appAppleId: APP_STORE_APP_APPLE_ID,
        onlineChecks,
      });
      const { environment, payload } = await verifier.transaction(
        readFileSync(evidence, "utf8").trim(),
      );

      expect({
        environment,
        bundleId: payload.bundleId,
        productId: payload.productId,
        type: payload.type,
        hasAccountToken: typeof payload.appAccountToken === "string",
        // The committed fixture is this purchase, redacted: same fields.
        fields: Object.keys(payload).sort(),
      }).toEqual({
        environment: StoreEnvironment.SANDBOX,
        bundleId: APP_STORE_BUNDLE_ID,
        productId: "io.beancount.premium.monthly",
        type: "Auto-Renewable Subscription",
        hasAccountToken: true,
        fields: Object.keys(aTransaction()).sort(),
      });
    },
    30_000,
  );
});
