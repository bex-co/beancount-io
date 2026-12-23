import { execFileSync } from "node:child_process";

/**
 * Whether an OpenSSH binary exists on this machine.
 *
 * A few tests here deliberately check the proxy against OpenSSH itself:
 * fingerprints against `ssh-keygen`, because asserting one against our own
 * implementation would prove nothing, and a real `git` over `ssh`, because
 * that is what users run. That is worth keeping, but it cannot be a hard
 * requirement: a runner without OpenSSH should not read as a failing proxy.
 * Those tests skip when the binary is absent and run everywhere it is
 * present, which includes every developer machine and the compose stack.
 *
 * Everything else generates keys and connects through ssh2 instead, so the
 * suite as a whole depends on no external binary.
 */
function hasBinary(name: string, args: string[]): boolean {
  try {
    execFileSync(name, args, { stdio: "ignore" });
    return true;
  } catch (err) {
    // `-h` exits non-zero on some builds while still being present; only a
    // missing binary means we cannot use it.
    return (err as NodeJS.ErrnoException)?.code !== "ENOENT";
  }
}

/** `it`, unless `ssh-keygen` is missing. */
export const itWithSshKeygen = hasBinary("ssh-keygen", ["-h"]) ? it : it.skip;

/** `describe`, unless the `ssh` client is missing. */
export const describeWithSsh = hasBinary("ssh", ["-V"])
  ? describe
  : describe.skip;
