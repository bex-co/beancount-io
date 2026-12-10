import {
  GooglePushRefused,
  GooglePushVerifier,
} from "../google-play-push-verifier";
import {
  PUSH_AUDIENCE,
  PUSH_SENDER,
  pushSigner,
  type PushSigner,
} from "./google-play-push-signer";

let google: PushSigner;
let verifier: GooglePushVerifier;

beforeAll(async () => {
  google = await pushSigner();
  verifier = new GooglePushVerifier({
    audience: PUSH_AUDIENCE,
    serviceAccount: PUSH_SENDER,
    keys: google.keys,
  });
});

const refusal = (retryable: boolean) =>
  expect.objectContaining({ name: "GooglePushRefused", retryable });

describe("GooglePushVerifier (ADR 001 D7)", () => {
  it("accepts Google's token for this endpoint from the push subscription's account", async () => {
    await expect(
      verifier.verify(await google.authorization()),
    ).resolves.toBeUndefined();
  });

  it("accepts Google's issuer written without its scheme", async () => {
    await expect(
      verifier.verify(
        await google.authorization({ iss: "accounts.google.com" }),
      ),
    ).resolves.toBeUndefined();
  });

  it.each([
    ["no header", async () => undefined],
    ["an empty bearer", async () => "Bearer "],
    ["another scheme", async () => "Basic dXNlcjpwYXNz"],
    ["a token that is not a JWT", async () => "Bearer not-a-jwt"],
    [
      "a token signed by another key",
      async () => (await pushSigner()).authorization(),
    ],
    [
      "another audience",
      () => google.authorization({ aud: "https://beancount.example/other" }),
    ],
    [
      "another issuer",
      () => google.authorization({ iss: "https://issuer.example" }),
    ],
    [
      "another sender",
      () =>
        google.authorization({
          email: "someone@example-project.iam.gserviceaccount.com",
        }),
    ],
    [
      "an unverified sender",
      () => google.authorization({ email_verified: false }),
    ],
    ["no sender", () => google.authorization({ email: undefined })],
    ["an expired token", () => google.authorization({}, "-10m")],
  ])("refuses %s, for good", async (_case, header) => {
    await expect(verifier.verify(await header())).rejects.toEqual(
      refusal(false),
    );
  });

  it("asks for a retry when Google's signing keys cannot be fetched", async () => {
    const offline = new GooglePushVerifier({
      audience: PUSH_AUDIENCE,
      serviceAccount: PUSH_SENDER,
      keys: async () => {
        throw new TypeError("fetch failed");
      },
    });

    await expect(offline.verify(await google.authorization())).rejects.toEqual(
      refusal(true),
    );
    await expect(
      offline.verify(await google.authorization()),
    ).rejects.toBeInstanceOf(GooglePushRefused);
  });
});
