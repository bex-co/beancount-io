import { describe, expect, it } from "vitest";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { keyRefusalMessageKey, looksLikePrivateKey } from "../ssh-key";

// Armored headers are built at run time so the repository's secret scan
// never sees a private key file in this source.
const DASHES = "-".repeat(5);
const armored = (label: string, dashes = DASHES, gap = "") =>
  [
    `${dashes}${gap}${["BEGIN", label].join(" ")}${gap}${dashes}`,
    "b3BlbnNzaC1rZXktdjEAAAAABG5vbmUAAAAEbm9uZQ",
    `${dashes}${gap}${["END", label].join(" ")}${gap}${dashes}`,
  ].join("\n");

const PUBLIC_KEYS = [
  "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIOMqqnkVzrm0SdG6UOoqKLsabgH5C9okWi0dh2l9GKJl laptop",
  "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7 me@example.com",
  "ecdsa-sha2-nistp256 AAAAE2VjZHNhLXNoYTItbmlzdHAyNTYAAAAIbmlzdHAyNTY=",
  "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5QG9wZW5zc2guY29t",
  armored("PUBLIC KEY"),
  armored("RSA PUBLIC KEY"),
  // RFC 4716, which PuTTYgen exports as the public half.
  armored("SSH2 PUBLIC KEY", "----", " "),
];

describe("looksLikePrivateKey", () => {
  it.each([
    ["OpenSSH", armored("OPENSSH PRIVATE KEY")],
    ["PKCS#1 RSA", armored("RSA PRIVATE KEY")],
    ["PKCS#1 DSA", armored("DSA PRIVATE KEY")],
    ["EC", armored("EC PRIVATE KEY")],
    ["PKCS#8", armored("PRIVATE KEY")],
    ["encrypted PKCS#8", armored("ENCRYPTED PRIVATE KEY")],
    ["SSH.com", armored("SSH2 ENCRYPTED PRIVATE KEY", "----", " ")],
    ["OpenPGP", armored("PGP PRIVATE KEY BLOCK")],
    ["lower-case", armored("OPENSSH PRIVATE KEY").toLowerCase()],
    ["after other text", `my key:\n${armored("OPENSSH PRIVATE KEY")}`],
    [
      "PuTTY v3",
      "PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nComment: laptop",
    ],
    ["PuTTY v2", "PuTTY-User-Key-File-2: ssh-rsa\nEncryption: none"],
  ])("recognizes a %s private key", (_format, text) => {
    expect(looksLikePrivateKey(text)).toBe(true);
  });

  it.each(PUBLIC_KEYS)("accepts the public key %s", (text) => {
    expect(looksLikePrivateKey(text)).toBe(false);
  });
});

const refusal = (message: string, code = "BAD_USER_INPUT") =>
  new CombinedGraphQLErrors({
    errors: [{ message, extensions: { code } }],
  });

describe("keyRefusalMessageKey", () => {
  // The git server's own words, passed through as BAD_USER_INPUT.
  it.each([
    ["Key title has been used", "userSettings.keyTitleInUse"],
    [
      "Key content has been used as non-deploy key",
      "userSettings.keyAlreadyAdded",
    ],
    ["Invalid key content: no key type detected", "userSettings.keyInvalid"],
    ["Unable to verify key content", "userSettings.keyInvalid"],
  ])("names the refusal %j", (message, key) => {
    expect(keyRefusalMessageKey(refusal(message))).toBe(key);
  });

  it("lists the likely causes for a refusal it cannot tell apart", () => {
    expect(keyRefusalMessageKey(refusal("Validation failed"))).toBe(
      "userSettings.keyRefused",
    );
  });

  it("leaves anything that is not a refusal of the input to the general text", () => {
    expect(
      keyRefusalMessageKey(refusal("Key title has been used", "CONFLICT")),
    ).toBeNull();
    expect(
      keyRefusalMessageKey(refusal("down", "SERVICE_UNAVAILABLE")),
    ).toBeNull();
    expect(keyRefusalMessageKey(new TypeError("Failed to fetch"))).toBeNull();
    expect(keyRefusalMessageKey(new Error("Key title has been used"))).toBe(
      null,
    );
  });
});
