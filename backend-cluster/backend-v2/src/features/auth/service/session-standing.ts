import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import { accountMayAuthenticate, type Identity } from "@/server/api/identity";
import { UnauthenticatedError } from "@/shared/errors";

/**
 * Issue something from a session under its account's row lock, and only while
 * that session stands. A password reset holds the same lock while it ends
 * every session and revokes every grant and pending link
 * (`AuthService.resetPassword`), so what `issue` creates either comes first,
 * and the reset ends it too, or is refused: a reset that came first has ended
 * the session. A blocked account is refused as if its session had ended.
 */
export function whileSessionStands<T>(
  db: DbExecutor,
  models: Pick<IModels, "user" | "jwt">,
  identity: Pick<Identity, "userId" | "tokenId">,
  issue: (tx: DbExecutor) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    const user = await models.user.getByIdForUpdate(tx, identity.userId);
    if (
      !accountMayAuthenticate(user) ||
      !identity.tokenId ||
      !(await models.jwt.exists(tx, identity.tokenId))
    ) {
      throw new UnauthenticatedError("This session has ended");
    }
    return issue(tx);
  });
}
