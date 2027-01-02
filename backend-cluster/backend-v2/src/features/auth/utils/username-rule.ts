import { BadUserInputError, ConflictError } from "@/shared/errors";

/**
 * The username rule sign-up publishes (the dashboard registration form): 1–20
 * lowercase letters and digits, with single underscores between them. A
 * username is the owner segment of every ledger URL, so a rename is held to it
 * too. Existing names that predate the rule keep working; only a change is
 * checked (w0/036).
 *
 * The underscores are the Git host's rule. Gitea refuses a `_` at either end
 * and two in a row since 1.19 (`IsValidUsername` in its
 * `modules/validation/helpers.go`), so such a name failed only after the code
 * from the mail (w31-routine/795).
 */
const USERNAME_PATTERN = /^(?=.{1,20}$)[a-z0-9]+(?:_[a-z0-9]+)*$/;

export const USERNAME_RULE =
  "Usernames use 1–20 lowercase letters or numbers, with single underscores between them.";

/** Refuses a username outside the rule as a field-level `BAD_USER_INPUT`. */
export function assertValidUsername(username: string): void {
  // `RegExp.test` stringifies its argument, and "undefined" fits the pattern.
  if (typeof username !== "string" || !USERNAME_PATTERN.test(username)) {
    throw new BadUserInputError(USERNAME_RULE, "username");
  }
}

/**
 * A name that cannot be had: somebody has it, here or on the Git host, or that
 * host reserves it for itself. Which names it reserves only its answer says.
 */
export class UsernameUnavailableError extends ConflictError {
  constructor(username: string, why: "TAKEN" | "RESERVED" = "TAKEN") {
    super("Username", why === "TAKEN" ? username : `${username} is reserved`, {
      reasonCode: `USERNAME_${why}`,
      hint: "Choose another username.",
    });
  }
}

const noneFree = () =>
  new ConflictError("Username", "no free name was found for this address", {
    hint: "Sign up with a username of your choice.",
  });

/**
 * A username in the rule for a sign-up that did not choose one, derived from
 * the email's local part: lowercased, whatever else is in it mapped to single
 * `_` between letters and digits, cut to 20, then numbered while `isTaken`
 * says the name is in use (`John.Doe+x@…` → `john_doe_x`, else `john_doe_x2`,
 * …). Taking the local part as it was let uppercase, dots, `+tags`, over-long
 * and already-taken names reach the git host (w0/046), which also refuses a
 * `_` at either end and two in a row (w31-routine/794).
 */
export async function usernameFromEmail(
  email: string,
  isTaken: (username: string) => Promise<boolean>,
): Promise<string> {
  const base =
    (email.split("@")[0] ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "_")
      .replace(/^_/, "")
      .slice(0, 20)
      .replace(/_$/, "") || "user";
  if (!(await isTaken(base))) return base;
  for (let n = 2; n < 10_000; n++) {
    const suffix = String(n);
    const candidate = base.slice(0, 20 - suffix.length) + suffix;
    if (!(await isTaken(candidate))) return candidate;
  }
  throw noneFree();
}

/** The Git host refuses this many names, and the sign-up gives up. */
const MAX_REFUSED_NAMES = 10;

/**
 * Make an account for a sign-up that did not choose a username. `isTaken`
 * knows the names we have, and the Git host may refuse one all the same: it
 * reserves some, and can have one that we do not. `make` then gets the next.
 * It ends at any other failure, which says nothing about the name.
 */
export async function makeWithUsernameFromEmail<T>(
  email: string,
  isTaken: (username: string) => Promise<boolean>,
  make: (username: string) => Promise<T>,
): Promise<T> {
  const unavailable = new Set<string>();
  for (let refused = 0; refused < MAX_REFUSED_NAMES; refused++) {
    const username = await usernameFromEmail(email, async (name) => {
      if (!unavailable.has(name) && (await isTaken(name)))
        unavailable.add(name);
      return unavailable.has(name);
    });
    try {
      return await make(username);
    } catch (error) {
      if (!(error instanceof UsernameUnavailableError)) throw error;
      unavailable.add(username);
    }
  }
  throw noneFree();
}
