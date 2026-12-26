import { createHash } from "node:crypto";
import { customAlphabet } from "nanoid";

// Base58 alphabet (Bitcoin/IPFS style - excludes 0, O, I, l to avoid confusion)
const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/**
 * Generates a Base58-encoded nanoid string suitable for usernames and short identifiers
 * Base58 is URL-safe and avoids confusing characters (0, O, I, l)
 *
 * @param length - Length of the generated ID (default: 12)
 * @returns A random Base58 string
 *
 * @example
 * const id = nanoidBase58(); // "3ZqE8yK9mXpN"
 * const username = `un_${nanoidBase58()}`; // "un_3ZqE8yK9mXpN"
 */
export function nanoidBase58(length: number = 12): string {
  const generator = customAlphabet(BASE58_ALPHABET, length);
  return generator();
}

/** A Base58 id, of at most 32 characters, that is always the same for a `seed`. */
export function seededBase58(seed: string, length: number): string {
  const bytes = createHash("sha256").update(seed).digest().subarray(0, length);
  return Array.from(
    bytes,
    (byte) => BASE58_ALPHABET[byte % BASE58_ALPHABET.length],
  ).join("");
}

export function prefixedNanoidBase58(
  prefix: string,
  length: number = 20,
): string {
  return `${prefix}${nanoidBase58(length)}`;
}
