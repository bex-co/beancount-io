import {
  createLocalJWKSet,
  exportJWK,
  generateKeyPair,
  type JWTPayload,
  type JWTVerifyGetKey,
  SignJWT,
} from "jose";

/** The audience and sender a test push subscription is configured with. */
export const PUSH_AUDIENCE =
  "https://beancount.example/api-gateway/store-billing/google-play/notifications";
export const PUSH_SENDER =
  "play-billing-backend@example-project.iam.gserviceaccount.com";

/**
 * A stand-in for Google's OIDC signing keys: tokens shaped like the ones
 * Pub/Sub attaches to an authenticated push, signed with a key generated at
 * run time. `keys` is the JWKS the verifier checks them against.
 */
export interface PushSigner {
  keys: JWTVerifyGetKey;
  /** A push's Authorization header, with any claim overridden. */
  authorization(claims?: JWTPayload, expiresIn?: string): Promise<string>;
}

export async function pushSigner(): Promise<PushSigner> {
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  const jwk = {
    ...(await exportJWK(publicKey)),
    kid: "google-test",
    alg: "RS256",
  };
  return {
    keys: createLocalJWKSet({ keys: [jwk] }),
    async authorization(claims = {}, expiresIn = "1h") {
      const token = await new SignJWT({
        iss: "https://accounts.google.com",
        aud: PUSH_AUDIENCE,
        email: PUSH_SENDER,
        email_verified: true,
        sub: "100000000000000000001",
        azp: "100000000000000000001",
        ...claims,
      })
        .setProtectedHeader({ alg: "RS256", kid: "google-test", typ: "JWT" })
        .setIssuedAt()
        .setExpirationTime(expiresIn)
        .sign(privateKey);
      return `Bearer ${token}`;
    },
  };
}
