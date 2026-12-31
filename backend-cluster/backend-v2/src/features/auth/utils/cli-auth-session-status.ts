/**
 * The persisted CLI auth session's status vocabulary. It lives in utils/,
 * below the model, service and api/ adapters, so the wire mapping in
 * `api/cli-auth-wire.ts` can key its exhaustive `Record` on it without a
 * transport adapter importing the data layer.
 */
export type CliAuthSessionStatus =
  | "pending"
  | "authorized"
  | "denied"
  | "consumed";
