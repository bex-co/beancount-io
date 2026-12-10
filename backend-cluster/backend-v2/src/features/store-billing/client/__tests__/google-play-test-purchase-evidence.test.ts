import { readFileSync } from "node:fs";
import type { GooglePlaySubscription } from "../google-play-api";
import { googlePlayState } from "../../service/google-play-state";
import { aPlaySubscription } from "./google-play-fixtures";

/**
 * Opt-in: a real license tester's purchase, as `purchases.subscriptionsv2.get`
 * returned it, mapped exactly as production maps it. A real response carries
 * the purchase's identifiers, so it never enters the repository: set
 * GOOGLE_PLAY_TEST_PURCHASE to the path of a file holding one to run this.
 * Skipped otherwise, as in CI.
 *
 * The committed fixture is built from Google's documentation until a real
 * purchase exists. Its fields must then match the real response's, so a
 * mismatch here means replacing the fixture with a redacted copy of it.
 * Only non-identifying fields are compared, so a failure prints nothing
 * private.
 */
const evidence = process.env.GOOGLE_PLAY_TEST_PURCHASE ?? "";
const withEvidence = evidence ? describe : describe.skip;

const shape = (subscription: GooglePlaySubscription) => {
  const [item] = subscription.lineItems ?? [];
  const startedAt = Date.parse(subscription.startTime ?? "");
  const state = googlePlayState(
    { purchaseToken: "recorded", subscription, revokedAt: null },
    new Date(startedAt + 60_000),
  );
  return {
    environment: state?.environment,
    productId: state?.productId,
    basePlanId: state?.basePlanId,
    tier: state?.tier,
    cycle: state?.cycle,
    hasAccountId:
      typeof subscription.externalAccountIdentifiers
        ?.obfuscatedExternalAccountId === "string",
    fields: Object.keys(subscription).sort(),
    itemFields: Object.keys(item ?? {}).sort(),
  };
};

withEvidence("a real Google Play test purchase (opt-in)", () => {
  it("maps as the committed fixture does, with the same fields", () => {
    const recorded = JSON.parse(
      readFileSync(evidence, "utf8"),
    ) as GooglePlaySubscription;

    expect(shape(recorded)).toEqual(shape(aPlaySubscription()));
  });
});
