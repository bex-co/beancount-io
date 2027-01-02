/**
 * The public username rule, as backend-v2 enforces it on sign-up and rename
 * (`features/auth/utils/username-rule.ts`): 1–20 lowercase letters and digits,
 * with single underscores between them, as the Git host has it
 * (w31-routine/795). A username is the owner segment of every ledger URL.
 */
export const USERNAME_MAX_LENGTH = 20;
export const USERNAME_CHARACTERS = /^[a-z0-9_]+$/;
/** No underscore at an end, and no two in a row. */
export const USERNAME_UNDERSCORES = /^[^_]+(?:_[^_]+)*$/;

/**
 * The message key for the first part of the rule `username` breaks, or
 * `null` when it fits. Settings' rename checks it before submitting, as the
 * registration form does (w0/047).
 */
export function usernameRuleError(
  username: string,
):
  | "auth.usernameRequired"
  | "auth.usernameMaxLength"
  | "auth.usernameLowercaseAlphanumeric"
  | "auth.usernameUnderscores"
  | null {
  if (username.length === 0) return "auth.usernameRequired";
  if (username.length > USERNAME_MAX_LENGTH) return "auth.usernameMaxLength";
  if (!USERNAME_CHARACTERS.test(username)) {
    return "auth.usernameLowercaseAlphanumeric";
  }
  if (!USERNAME_UNDERSCORES.test(username)) return "auth.usernameUnderscores";
  return null;
}
