import { and, asc, eq, gt, inArray, ne, sql } from "drizzle-orm";
import { type DbExecutor } from "@/drizzle/drizzle";
import {
  PLAID_WARNINGS,
  PlaidItem,
  CreatePlaidItemInput,
  UpdatePlaidItemInput,
  IPlaidItemModel,
  PlaidItemBinding,
  PlaidItemUpdateBinding,
} from "./types";
import { plaidItems } from "./schema";
import { users } from "@/features/auth/data/user-model/schema";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";

export class PlaidItemPostgresModel implements IPlaidItemModel {
  private toPlainObject(row: typeof plaidItems.$inferSelect): PlaidItem {
    return {
      id: row.id,
      userId: row.userId,
      ledgerRepoId: row.ledgerRepoId,
      itemId: row.itemId,
      accessToken: row.accessToken,
      institutionId: row.institutionId,
      institutionName: row.institutionName,
      status: row.status as "active" | "requires_reauth" | "disabled",
      errorCode: row.errorCode ?? undefined,
      errorMessage: row.errorMessage ?? undefined,
      transactionsCursor: row.transactionsCursor ?? undefined,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  }

  public async getById(db: DbExecutor, id: string): Promise<PlaidItem | null> {
    const result = await db
      .select()
      .from(plaidItems)
      .where(eq(plaidItems.id, id))
      .limit(1);

    return result[0] ? this.toPlainObject(result[0]) : null;
  }

  public async getByItemId(
    db: DbExecutor,
    itemId: string,
  ): Promise<PlaidItem | null> {
    const result = await db
      .select()
      .from(plaidItems)
      .where(eq(plaidItems.itemId, itemId))
      .limit(1);

    return result[0] ? this.toPlainObject(result[0]) : null;
  }

  public async getByUserId(
    db: DbExecutor,
    userId: string,
  ): Promise<PlaidItem[]>;
  public async getByUserId(
    db: DbExecutor,
    userId: string,
    options: { lockUser: true },
  ): Promise<PlaidItem[] | null>;
  public async getByUserId(
    db: DbExecutor,
    userId: string,
    options?: { lockUser: true },
  ): Promise<PlaidItem[] | null> {
    if (options?.lockUser) {
      // The lock a foreign key takes: only what deletes the user's row, or
      // locks it for an update, waits.
      const user = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.id, userId))
        .for("key share");
      if (user.length === 0) return null;
    }

    const result = await db
      .select()
      .from(plaidItems)
      .where(eq(plaidItems.userId, userId));

    return result.map((row) => this.toPlainObject(row));
  }

  public async getByLedgerRepoIdAndUserId(
    db: DbExecutor,
    ledgerRepoId: number,
    userId: string,
  ): Promise<PlaidItem[]> {
    const result = await db
      .select()
      .from(plaidItems)
      .where(
        and(
          eq(plaidItems.ledgerRepoId, ledgerRepoId),
          eq(plaidItems.userId, userId),
        ),
      )
      .orderBy(asc(plaidItems.createdAt), asc(plaidItems.id));

    return result.map((row) => this.toPlainObject(row));
  }

  public async getByLedgerRepoId(
    db: DbExecutor,
    ledgerRepoId: number,
  ): Promise<PlaidItem[]> {
    const result = await db
      .select()
      .from(plaidItems)
      .where(eq(plaidItems.ledgerRepoId, ledgerRepoId));

    return result.map((row) => this.toPlainObject(row));
  }

  public async getLedgerRepoIds(db: DbExecutor): Promise<number[]> {
    const rows = await db
      .selectDistinct({ ledgerRepoId: plaidItems.ledgerRepoId })
      .from(plaidItems);

    return rows.map((row) => row.ledgerRepoId);
  }

  public async getActiveItems(
    db: DbExecutor,
    page: { afterId: string | null; limit: number },
  ): Promise<PlaidItem[]> {
    const result = await db
      .select()
      .from(plaidItems)
      .where(
        and(
          eq(plaidItems.status, "active"),
          page.afterId === null ? undefined : gt(plaidItems.id, page.afterId),
        ),
      )
      .orderBy(asc(plaidItems.id))
      .limit(page.limit);

    return result.map((row) => this.toPlainObject(row));
  }

  public async create(
    db: DbExecutor,
    input: CreatePlaidItemInput,
  ): Promise<PlaidItem> {
    const now = new Date();

    const result = await db
      .insert(plaidItems)
      .values({
        id: prefixedNanoidBase58("pitm_"),
        userId: input.userId,
        ledgerRepoId: input.ledgerRepoId,
        itemId: input.itemId,
        accessToken: input.accessToken,
        institutionId: input.institutionId,
        institutionName: input.institutionName,
        status: "active",
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    return this.toPlainObject(result[0]);
  }

  public async updateForBinding(
    db: DbExecutor,
    id: string,
    binding: PlaidItemUpdateBinding,
    { keepWarning, ...input }: UpdatePlaidItemInput,
  ): Promise<boolean> {
    // Decided by the row as it is now: a warning can come during a sync.
    const warned = inArray(plaidItems.errorCode, [...PLAID_WARNINGS]);
    const { errorCode = null, errorMessage = null } = input;
    const rows = await db
      .update(plaidItems)
      .set({
        ...input,
        ...(keepWarning && {
          errorCode: sql`case when ${warned} then ${plaidItems.errorCode} else ${errorCode} end`,
          errorMessage: sql`case when ${warned} then ${plaidItems.errorMessage} else ${errorMessage} end`,
        }),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(plaidItems.id, id),
          eq(plaidItems.userId, binding.userId),
          eq(plaidItems.ledgerRepoId, binding.ledgerRepoId),
          binding.status && eq(plaidItems.status, binding.status),
          binding.statusNot && ne(plaidItems.status, binding.statusNot),
          binding.errorCode
            ? eq(plaidItems.errorCode, binding.errorCode)
            : undefined,
        ),
      )
      .returning({ id: plaidItems.id });
    return rows.length === 1;
  }

  public async deleteForBinding(
    db: DbExecutor,
    id: string,
    binding: PlaidItemBinding,
  ): Promise<boolean> {
    const rows = await db
      .delete(plaidItems)
      .where(
        and(
          eq(plaidItems.id, id),
          eq(plaidItems.userId, binding.userId),
          eq(plaidItems.ledgerRepoId, binding.ledgerRepoId),
        ),
      )
      .returning({ id: plaidItems.id });
    return rows.length === 1;
  }

  public async deleteByUserId(db: DbExecutor, userId: string): Promise<void> {
    await db.delete(plaidItems).where(eq(plaidItems.userId, userId));
  }

  public async deleteByLedgerRepoId(
    db: DbExecutor,
    ledgerRepoId: number,
  ): Promise<void> {
    await db
      .delete(plaidItems)
      .where(eq(plaidItems.ledgerRepoId, ledgerRepoId));
  }
}
