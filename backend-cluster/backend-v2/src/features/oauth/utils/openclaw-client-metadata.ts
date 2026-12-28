/**
 * The client metadata document OpenClaw signs in with. OpenClaw publishes none
 * of its own and has no client id setting, but `--oauth-client-metadata-url`
 * takes any document that lists its loopback callback. Beancount.io serves this
 * one (`well-known-route.ts`), and every deployment accepts it.
 */
export const OPENCLAW_CLIENT_METADATA = {
  client_id: "https://beancount.io/.well-known/openclaw-client-metadata.json",
  client_name: "OpenClaw",
  client_uri: "https://openclaw.ai",
  application_type: "native",
  redirect_uris: [
    "http://127.0.0.1:8989/oauth/callback",
    "http://localhost:8989/oauth/callback",
  ],
  grant_types: ["authorization_code", "refresh_token"],
  response_types: ["code"],
  token_endpoint_auth_method: "none",
} as const;
