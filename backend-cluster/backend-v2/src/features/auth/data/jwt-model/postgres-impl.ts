import { randomUUID } from "crypto";
import { eq, and, lt } from "drizzle-orm";
import { getExpireEpoch } from "@/shared/expire-epoch";
import {
  CLI_SESSION_TTL_MINS,
  IJwtModel,
  SessionJwtVerification,
  SessionTokenOptions,
} from "./types";
import { jwts } from "./schema";
import { logger } from "@/shared/logger";
import { type DbExecutor } from "@/drizzle/drizzle";
import { signJwt, verifyJwt } from "@/features/auth/utils/jwt-crypto-utils";

const jwtLogger = logger.child({ module: "jwt-model" });

/**
 * `exp` and `iat` are read from the clock separately and rounded down to whole
 * seconds, so a token's `exp - iat` can miss the life it was given slightly.
 */
const LIFETIME_TOLERANCE_SECONDS = 60;

type Opts = {
  secret: string;
  expMins: number;
};

export class JwtPostgresModel implements IJwtModel {
  public secret: string;

  private expMins: number;

  constructor({ secret, expMins }: Opts) {
    this.secret = secret;
    this.expMins = expMins;
  }

  public async create(
    db: DbExecutor,
    userId: string,
    { cli = false, notAfter }: SessionTokenOptions = {},
  ): Promise<{ token: string; expireAt: Date }> {
    // A CLI sign-in only ever shortens the configured life, never extends it:
    // a deployment that gives browsers less than a month gives the CLI no more.
    const lifetimeMins = cli
      ? Math.min(CLI_SESSION_TTL_MINS, this.expMins)
      : this.expMins;
    const expireAt = new Date(
      Math.min(getExpireEpoch(lifetimeMins), notAfter?.getTime() ?? Infinity),
    );
    const createAt = new Date();

    // Generate UUID for new PostgreSQL JWTs (not ObjectId)
    // This allows distinguishing new tokens (UUID) from migrated tokens (ObjectId)
    const id = randomUUID();

    const result = await db
      .insert(jwts)
      .values({
        id,
        userId,
        expireAt,
        createAt,
        updateAt: createAt,
      })
      .returning();

    const record = result[0];

    const token = await signJwt(
      {
        jti: record.id,
        sub: userId,
        exp: Math.floor(expireAt.getTime() / 1000),
        iat: Math.floor(createAt.getTime() / 1000),
        cli,
      },
      this.secret,
    );

    return { token, expireAt: record.expireAt };
  }

  public isCliSession({
    cli,
    issuedAt,
    expiresAt,
  }: {
    cli?: boolean;
    issuedAt?: number;
    expiresAt?: number;
  }): boolean {
    if (cli !== undefined) return cli;
    // A token minted before the `cli` claim existed (2026-12-27) is told by its
    // life: at most CLI_SESSION_TTL_MINS, and less than this deployment gives a
    // browser. That misreads a CLI sign-in where browsers live a month or less,
    // and a browser one after the configured life is raised. Delete this
    // fallback 30 days after the release that added the claim is deployed:
    // every CLI token minted without it has expired by then, so a token
    // without the claim is a browser session.
    //
    // Every resolved session carries both claims; only other identities do not.
    if (issuedAt === undefined || expiresAt === undefined) return false;
    const lifetime = expiresAt - issuedAt;
    return (
      lifetime <= CLI_SESSION_TTL_MINS * 60 + LIFETIME_TOLERANCE_SECONDS &&
      lifetime < this.expMins * 60 - LIFETIME_TOLERANCE_SECONDS
    );
  }

  public async revoke(db: DbExecutor, token: string): Promise<boolean> {
    const decoded = await verifyJwt(token, this.secret);
    if (!decoded) {
      return false;
    }
    const deleted = await db
      .delete(jwts)
      .where(eq(jwts.id, decoded.jti))
      .returning({ id: jwts.id });
    return deleted.length > 0;
  }

  public async verify(
    db: DbExecutor,
    token: string,
  ): Promise<SessionJwtVerification | null> {
    const decoded = await verifyJwt(token, this.secret);
    if (!decoded) {
      jwtLogger.debug("JWT signature verification failed");
      return null;
    }

    const result = await db
      .select()
      .from(jwts)
      .where(and(eq(jwts.id, decoded.jti), eq(jwts.userId, decoded.sub)))
      .limit(1);

    const found = result[0];
    if (!found) {
      return null;
    }

    // The claims, not the row: `exp` is what every other holder of this token
    // will act on, and a row whose `expireAt` had drifted from it would make
    // introspection describe a token nobody else sees.
    return {
      userId: found.userId,
      tokenId: decoded.jti,
      issuedAt: decoded.iat,
      expiresAt: decoded.exp,
      cli: typeof decoded.cli === "boolean" ? decoded.cli : undefined,
    };
  }

  public async exists(db: DbExecutor, tokenId: string): Promise<boolean> {
    const result = await db
      .select({ id: jwts.id })
      .from(jwts)
      .where(eq(jwts.id, tokenId))
      .limit(1);
    return result.length > 0;
  }

  public async deleteByUserId(db: DbExecutor, userId: string): Promise<void> {
    await db.delete(jwts).where(eq(jwts.userId, userId));
  }

  public async deleteExpired(db: DbExecutor): Promise<void> {
    await db.delete(jwts).where(lt(jwts.expireAt, new Date()));
  }
}
