import { cleanFreeText } from "../../common/clean-free-text";
import {
  graphQLErrorCodes,
  graphQLErrorExtensions,
} from "../../common/graphql-error-codes";

export type ProfileValues = {
  firstName: string;
  lastName: string;
  username: string;
};

export type ProfileChanges = {
  /** Both names together: the API clears a name it isn't sent. */
  name?: { firstName: string; lastName: string };
  username?: string;
};

/**
 * A field as a save sends it: cleaned like the app's other saved text, a Pinyin
 * word's gaps included (w23-routine/502). One left as it was keeps its stored
 * text, so a mark already in it neither counts as an edit nor changes with the
 * other name.
 */
function fieldToSave(saved: string, edited: string): string {
  const before = saved.trim();
  return edited.trim() === before ? before : cleanFreeText(edited);
}

/**
 * What a failed name write says. When the username was already saved the
 * account and its ledgers are renamed, so "Failed to save" would be false and
 * would hide it; the retry then sends only the name (w21/288).
 */
export function nameFailureKey(
  usernameSaved: boolean,
): "profilePartialSave" | "saveFailed" {
  return usernameSaved ? "profilePartialSave" : "saveFailed";
}

/** The writes a save needs: nothing for untouched fields, so renaming
 * yourself never also renames your ledgers' owner. */
export function profileChanges(
  saved: ProfileValues,
  edited: ProfileValues,
): ProfileChanges {
  const firstName = fieldToSave(saved.firstName, edited.firstName);
  const lastName = fieldToSave(saved.lastName, edited.lastName);
  const username = fieldToSave(saved.username, edited.username);
  const changes: ProfileChanges = {};
  if (
    firstName !== saved.firstName.trim() ||
    lastName !== saved.lastName.trim()
  ) {
    changes.name = { firstName, lastName };
  }
  if (username !== saved.username.trim()) {
    changes.username = username;
  }
  return changes;
}

/**
 * Sign-up's username rule, which the API also enforces on a rename: 1–20
 * lowercase letters a–z and digits, with single underscores between them
 * (w0/036, w31-routine/795).
 */
const USERNAME_PATTERN = /^(?=.{1,20}$)[a-z0-9]+(?:_[a-z0-9]+)*$/;

/**
 * Whether the edited username may be saved. An unchanged name always may, so
 * an account whose name predates the rule can still save its other fields;
 * a new name must follow the rule.
 */
export function usernameAllowed(saved: string, edited: string): boolean {
  const name = fieldToSave(saved, edited);
  return name === saved.trim() || USERNAME_PATTERN.test(name);
}

/** The field message for a refused rename, or null for a non-field failure:
 * `CONFLICT` is a taken name, or one the service keeps for itself when its
 * reason says so, and `BAD_USER_INPUT` one outside the rule. Only the typed
 * codes decide, never message text. */
export function usernameErrorKey(
  error: unknown,
):
  | "profileUsernameReserved"
  | "profileUsernameTaken"
  | "profileUsernameRule"
  | null {
  const codes = graphQLErrorCodes(error);
  const reserved = graphQLErrorExtensions(error).some(
    ({ reasonCode }) => reasonCode === "USERNAME_RESERVED",
  );
  if (reserved) return "profileUsernameReserved";
  if (codes.includes("CONFLICT")) return "profileUsernameTaken";
  if (codes.includes("BAD_USER_INPUT")) return "profileUsernameRule";
  return null;
}
