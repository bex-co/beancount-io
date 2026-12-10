import { androidpublisher } from "@googleapis/androidpublisher";
import {
  GooglePlayDeveloperApi,
  GooglePlayError,
  parseServiceAccountKey,
} from "../google-play-api";
import { aPlaySubscription, PLAY_TOKEN } from "./google-play-fixtures";

const PACKAGE = "io.beancount.android";
const BASE = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${PACKAGE}/purchases`;

interface Sent {
  method: string;
  url: string;
  body: unknown;
}

/**
 * The real Android Publisher client, sending its HTTP requests to `answer`
 * instead of Google. Each request is recorded as Google would receive it.
 */
function api(answer: (sent: Sent) => Response) {
  const sent: Sent[] = [];
  const client = androidpublisher({
    version: "v3",
    // An API key needs no token exchange, so nothing reaches Google's
    // OAuth server either.
    auth: "test-api-key",
    retry: false,
    fetchImplementation: async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input));
      url.searchParams.delete("key");
      const request = {
        method: init?.method ?? "GET",
        url: url.toString(),
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      };
      sent.push(request);
      return answer(request);
    },
  });
  return { publisher: new GooglePlayDeveloperApi(PACKAGE, client), sent };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const googleError = (status: number, message: string) =>
  json(status, { error: { code: status, message, errors: [{ message }] } });

describe("GooglePlayDeveloperApi (ADR 001 D7, D10)", () => {
  it("reads a subscription with subscriptionsv2.get for this app's package", async () => {
    const { publisher, sent } = api(() => json(200, aPlaySubscription()));

    const subscription = await publisher.subscription(PLAY_TOKEN);

    expect(sent).toEqual([
      {
        method: "GET",
        url: `${BASE}/subscriptionsv2/tokens/${PLAY_TOKEN}`,
        body: undefined,
      },
    ]);
    expect(subscription).toEqual(aPlaySubscription());
  });

  it("acknowledges with purchases.subscriptions.acknowledge", async () => {
    const { publisher, sent } = api(() => new Response(null, { status: 204 }));

    await publisher.acknowledge("premium", PLAY_TOKEN);

    expect(sent).toEqual([
      {
        method: "POST",
        url: `${BASE}/subscriptions/premium/tokens/${PLAY_TOKEN}:acknowledge`,
        body: undefined,
      },
    ]);
  });

  it("stops renewal with subscriptionsv2.cancel, as the account holder's request", async () => {
    const { publisher, sent } = api(() => json(200, {}));

    await publisher.cancelRenewal(PLAY_TOKEN);

    expect(sent).toEqual([
      {
        method: "POST",
        url: `${BASE}/subscriptionsv2/tokens/${PLAY_TOKEN}:cancel`,
        body: {
          cancellationContext: {
            cancellationType: "USER_REQUESTED_STOP_RENEWALS",
          },
        },
      },
    ]);
  });

  it.each([
    [400, "Invalid Value"],
    [404, "The purchase token was not found."],
    [410, "The subscription purchase is no longer available for query."],
  ])("treats %i as Google refusing the token", async (status, message) => {
    const { publisher } = api(() => googleError(status, message));

    await expect(publisher.subscription(PLAY_TOKEN)).rejects.toEqual(
      new GooglePlayError(true, status),
    );
  });

  it.each([
    [401, "Request had invalid authentication credentials."],
    [403, "The current user has insufficient permissions."],
    [429, "Quota exceeded."],
    [500, "Internal error."],
    [503, "Backend Error"],
  ])(
    "treats %i as a failure the same token may survive",
    async (status, message) => {
      const { publisher } = api(() => googleError(status, message));

      const failure = await publisher
        .acknowledge("premium", PLAY_TOKEN)
        .catch((error: unknown) => error);

      expect(failure).toBeInstanceOf(GooglePlayError);
      expect(failure).toMatchObject({ refused: false, httpStatus: status });
    },
  );

  it("treats a network failure as one the same token may survive", async () => {
    const { publisher } = api(() => {
      throw new TypeError("fetch failed");
    });

    await expect(publisher.cancelRenewal(PLAY_TOKEN)).rejects.toMatchObject({
      name: "GooglePlayError",
      refused: false,
      httpStatus: null,
    });
  });
});

describe("parseServiceAccountKey", () => {
  it("reads the account from a key compacted onto one line", () => {
    // A multi-line stand-in: a real key's PEM block is a secret-scan finding.
    const privateKey = "placeholder key line 1\nplaceholder key line 2\n";
    const key = JSON.stringify({
      type: "service_account",
      client_email: "play-billing-backend@example.iam.gserviceaccount.com",
      private_key: privateKey,
    });

    expect(key).not.toContain("\n");
    expect(parseServiceAccountKey(key)).toEqual({
      clientEmail: "play-billing-backend@example.iam.gserviceaccount.com",
      privateKey,
    });
  });

  it.each([
    ["an unset key", ""],
    ["text that is not JSON", "not json"],
    ["JSON without the account", JSON.stringify({ type: "authorized_user" })],
  ])("answers none for %s", (_case, value) => {
    expect(parseServiceAccountKey(value)).toBeNull();
  });
});
