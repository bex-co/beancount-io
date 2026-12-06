import { CombinedGraphQLErrors } from "@apollo/client/errors";

/**
 * The first line of a private key file in any armored format: OpenSSH, PKCS#1
 * (RSA, DSA, EC), PKCS#8 (plain or encrypted), SSH.com's four-dash form and
 * OpenPGP. A public key never says PRIVATE KEY, and base64 has no spaces or
 * dashes, so a public key line cannot match.
 */
const PRIVATE_KEY_HEADER = /-{4,5} ?BEGIN [A-Z0-9 ]{0,40}PRIVATE KEY/i;
/** A PuTTY .ppk file: `PuTTY-User-Key-File-<version>: <algorithm>`. */
const PUTTY_PRIVATE_KEY = /^PuTTY-User-Key-File-\d+:/im;

/**
 * Whether pasted text is (or contains) a private key, so the dialog can keep
 * it in the browser instead of sending it to be refused (w3-routine/678).
 */
export function looksLikePrivateKey(text: string): boolean {
  return PRIVATE_KEY_HEADER.test(text) || PUTTY_PRIVATE_KEY.test(text);
}

/**
 * The git server refuses a key with a 422, which reaches the dashboard as
 * BAD_USER_INPUT carrying the git server's own message (Gitea 1.24's
 * HandleCheckKeyStringError and HandleAddKeyError). The message is never
 * shown; only which refusal it is.
 */
const KEY_REFUSALS: ReadonlyArray<readonly [RegExp, string]> = [
  [/Key title has been used/i, "userSettings.keyTitleInUse"],
  [/Key content has been used/i, "userSettings.keyAlreadyAdded"],
  [
    /Invalid key content|Unable to verify key content/i,
    "userSettings.keyInvalid",
  ],
];

/**
 * The catalog key that says why the server refused a new key: a specific
 * reason when the refusal names one, otherwise a message listing the likely
 * causes. `null` for anything that is not a refusal of the input (an outage,
 * a lost connection, a sign-in that expired), which keeps its general text.
 */
export function keyRefusalMessageKey(error: unknown): string | null {
  if (!CombinedGraphQLErrors.is(error)) return null;
  const refusals = error.errors.filter(
    (gqlError) => gqlError.extensions?.code === "BAD_USER_INPUT",
  );
  if (refusals.length === 0) return null;
  for (const { message } of refusals) {
    for (const [pattern, key] of KEY_REFUSALS) {
      if (pattern.test(message)) return key;
    }
  }
  return "userSettings.keyRefused";
}
