import { createHash } from "node:crypto";
import { generateLedgerPassword } from "@/features/auth/utils/ledger-password";
import { CACHE_KEYS, TTL, type CacheHelper } from "@/shared/cache";

/** From the latest attempt: its user may come back to it days later. */
const KEPT_MS = 30 * TTL.HOUR_24;

export type SignUpPasswordStore = Pick<
  CacheHelper,
  "getStrict" | "setStrict" | "delStrict"
>;

/** The password for the Git host, and the row that the attempt was making. */
type Attempt = { password: string; userId: string };

const keyOf = (email: string) =>
  CACHE_KEYS.auth.signUpPassword(
    createHash("sha256").update(email).digest("hex"),
  );

/**
 * The Git host password for a sign-up with `email`: that of an attempt which
 * did not finish, or a new one. It is all that can open an account which such
 * an attempt left on the Git host, and its own row is gone with it.
 *
 * @param isAccount whether a user ID has a row; the password kept with one
 *   that has is that account's, and no one else's
 */
export async function signUpPassword(
  store: SignUpPasswordStore,
  email: string,
  isAccount: (userId: string) => Promise<boolean>,
): Promise<string> {
  const kept = await store.getStrict<Attempt>(keyOf(email));
  return kept && !(await isAccount(kept.userId))
    ? kept.password
    : generateLedgerPassword();
}

/** Before the Git host is told: afterwards it may be too late. */
export async function keepSignUpPassword(
  store: SignUpPasswordStore,
  email: string,
  attempt: Attempt,
): Promise<void> {
  await store.setStrict(keyOf(email), attempt, KEPT_MS);
}

/** The sign-up is finished. */
export async function forgetSignUpPassword(
  store: SignUpPasswordStore,
  email: string,
): Promise<void> {
  await store.delStrict(keyOf(email));
}
