import { and, eq } from "drizzle-orm";
import type { DbExecutor } from "@/drizzle/drizzle";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";
import { oidcIdentities, oidcUnlinks } from "./schema";
import type { IOidcIdentityModel } from "./types";

const byUserAndIssuer = (userId: string, issuer: string) =>
  and(eq(oidcIdentities.userId, userId), eq(oidcIdentities.issuer, issuer));

const unlinkOf = (userId: string, issuer: string) =>
  and(eq(oidcUnlinks.userId, userId), eq(oidcUnlinks.issuer, issuer));

export class OidcIdentityPostgresModel implements IOidcIdentityModel {
  async findUserId(
    db: DbExecutor,
    issuer: string,
    sub: string,
  ): Promise<string | null> {
    const [row] = await db
      .select({ userId: oidcIdentities.userId })
      .from(oidcIdentities)
      .where(
        and(eq(oidcIdentities.issuer, issuer), eq(oidcIdentities.sub, sub)),
      )
      .limit(1);
    return row?.userId ?? null;
  }

  async isLinked(db: DbExecutor, userId: string, issuer: string) {
    const [row] = await db
      .select({ id: oidcIdentities.id })
      .from(oidcIdentities)
      .where(byUserAndIssuer(userId, issuer))
      .limit(1);
    return row !== undefined;
  }

  link(
    db: DbExecutor,
    input: { issuer: string; sub: string; userId: string },
  ): Promise<boolean> {
    return db.transaction(async (tx) => {
      const created = await tx
        .insert(oidcIdentities)
        .values({ id: prefixedNanoidBase58("oidc_"), ...input })
        .onConflictDoNothing()
        .returning({ id: oidcIdentities.id });
      if (!created.length) return false;
      await tx.delete(oidcUnlinks).where(unlinkOf(input.userId, input.issuer));
      return true;
    });
  }

  async unlink(db: DbExecutor, userId: string, issuer: string) {
    await db.transaction(async (tx) => {
      await tx.delete(oidcIdentities).where(byUserAndIssuer(userId, issuer));
      await tx
        .insert(oidcUnlinks)
        .values({ userId, issuer })
        .onConflictDoNothing();
    });
  }

  async hasUnlinked(db: DbExecutor, userId: string, issuer: string) {
    const [row] = await db
      .select({ userId: oidcUnlinks.userId })
      .from(oidcUnlinks)
      .where(unlinkOf(userId, issuer))
      .limit(1);
    return row !== undefined;
  }

  async deleteByUserId(db: DbExecutor, userId: string) {
    await db.delete(oidcIdentities).where(eq(oidcIdentities.userId, userId));
    await db.delete(oidcUnlinks).where(eq(oidcUnlinks.userId, userId));
  }
}
