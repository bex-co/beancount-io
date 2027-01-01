import { refusedFor } from "@/common/lib/errors/error-message";

/**
 * The message key for a username the server would not give, or null for any
 * other error. The Git host alone knows which names it reserves, so a chosen
 * one can still be refused after the code from the mail.
 */
export function usernameRefusalKey(
  error: unknown,
): "auth.usernameReserved" | "auth.usernameTaken" | null {
  if (refusedFor(error, "USERNAME_RESERVED")) return "auth.usernameReserved";
  if (refusedFor(error, "USERNAME_TAKEN")) return "auth.usernameTaken";
  return null;
}
