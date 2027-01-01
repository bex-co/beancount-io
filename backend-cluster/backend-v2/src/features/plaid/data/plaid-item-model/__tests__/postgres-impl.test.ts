import { PgDialect } from "drizzle-orm/pg-core";
import { PlaidItemPostgresModel } from "../postgres-impl";
import type { CreatePlaidItemInput } from "../types";

// Mock the database
const mockDb = {
  insert: jest.fn().mockReturnThis(),
  values: jest.fn().mockReturnThis(),
  returning: jest.fn(),
  select: jest.fn().mockReturnThis(),
  from: jest.fn().mockReturnThis(),
  where: jest.fn().mockReturnThis(),
  orderBy: jest.fn().mockReturnThis(),
  limit: jest.fn().mockReturnThis(),
  update: jest.fn().mockReturnThis(),
  set: jest.fn().mockReturnThis(),
  delete: jest.fn().mockReturnThis(),
} as any;

describe("PlaidItemPostgresModel", () => {
  let model: PlaidItemPostgresModel;

  beforeEach(() => {
    model = new PlaidItemPostgresModel();
    jest.clearAllMocks();
  });

  describe("create", () => {
    it("should generate a prefixed ID when creating a Plaid item", async () => {
      const input: CreatePlaidItemInput = {
        userId: "test-user-id",
        ledgerRepoId: 42,
        itemId: "plaid-item-external-id",
        accessToken: "access-token-123",
        institutionId: "ins_123",
        institutionName: "Test Bank",
      };

      const mockCreatedItem = {
        id: "pitm_3ZqE8yK9mXpN12345678",
        userId: input.userId,
        ledgerRepoId: 42,
        itemId: input.itemId,
        accessToken: input.accessToken,
        institutionId: input.institutionId,
        institutionName: input.institutionName,
        status: "active",
        errorCode: null,
        errorMessage: null,
        transactionsCursor: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      mockDb.returning.mockResolvedValue([mockCreatedItem]);

      const result = await model.create(mockDb, input);

      // Verify that values() was called with an ID
      expect(mockDb.values).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.any(String),
          userId: input.userId,
          ledgerRepoId: 42,
          itemId: input.itemId,
          accessToken: input.accessToken,
          institutionId: input.institutionId,
          institutionName: input.institutionName,
          status: "active",
        }),
      );

      // Verify the generated ID has the correct prefix and format
      const generatedId = mockDb.values.mock.calls[0][0].id;
      expect(generatedId).toMatch(
        /^pitm_[123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz]{20}$/,
      );

      // Verify the result
      expect(result).toEqual({
        id: mockCreatedItem.id,
        userId: mockCreatedItem.userId,
        ledgerRepoId: 42,
        itemId: mockCreatedItem.itemId,
        accessToken: mockCreatedItem.accessToken,
        institutionId: mockCreatedItem.institutionId,
        institutionName: mockCreatedItem.institutionName,
        status: "active",
        createdAt: mockCreatedItem.createdAt,
        updatedAt: mockCreatedItem.updatedAt,
      });
    });

    it("should persist ledgerRepoId on the created item", async () => {
      const input: CreatePlaidItemInput = {
        userId: "test-user-id",
        ledgerRepoId: 42,
        itemId: "plaid-item-external-id",
        accessToken: "access-token-123",
        institutionId: "ins_123",
        institutionName: "Test Bank",
      };

      const mockCreatedItem = {
        id: "pitm_3ZqE8yK9mXpN12345678",
        userId: input.userId,
        ledgerRepoId: 42,
        itemId: input.itemId,
        accessToken: input.accessToken,
        institutionId: input.institutionId,
        institutionName: input.institutionName,
        status: "active",
        errorCode: null,
        errorMessage: null,
        transactionsCursor: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      mockDb.returning.mockResolvedValue([mockCreatedItem]);

      const result = await model.create(mockDb, input);

      expect(mockDb.values).toHaveBeenCalledWith(
        expect.objectContaining({ ledgerRepoId: 42 }),
      );
      expect(result.ledgerRepoId).toBe(42);
    });
  });

  describe("getByLedgerRepoIdAndUserId", () => {
    it("should query by the complete ledger and user binding", async () => {
      const mockRow = {
        id: "pitm_3ZqE8yK9mXpN12345678",
        userId: "test-user-id",
        ledgerRepoId: 42,
        itemId: "plaid-item-external-id",
        accessToken: "access-token-123",
        institutionId: "ins_123",
        institutionName: "Test Bank",
        status: "active",
        errorCode: null,
        errorMessage: null,
        transactionsCursor: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };

      mockDb.orderBy.mockResolvedValue([mockRow]);

      const result = await model.getByLedgerRepoIdAndUserId(
        mockDb,
        42,
        "test-user-id",
      );

      expect(mockDb.select).toHaveBeenCalled();
      expect(result).toEqual([expect.objectContaining({ ledgerRepoId: 42 })]);
    });

    it("should return an empty array when no items match", async () => {
      mockDb.orderBy.mockResolvedValue([]);

      const result = await model.getByLedgerRepoIdAndUserId(
        mockDb,
        999,
        "test-user-id",
      );

      expect(result).toEqual([]);
    });

    // Without one, a sync or a Reconnect, which write the row again, could move
    // its bank to another place in the list (w31-routine/745).
    it("should state the order the banks were connected in", async () => {
      mockDb.orderBy.mockResolvedValue([]);

      await model.getByLedgerRepoIdAndUserId(mockDb, 42, "test-user-id");

      const dialect = new PgDialect();
      expect(
        mockDb.orderBy.mock.calls[0].map(
          (key: Parameters<PgDialect["sqlToQuery"]>[0]) =>
            dialect.sqlToQuery(key).sql,
        ),
      ).toEqual(['"plaid_items"."created_at" asc', '"plaid_items"."id" asc']);
    });
  });

  describe("deleteByLedgerRepoId", () => {
    it("should delete plaid_items rows for the given ledgerRepoId", async () => {
      mockDb.where.mockResolvedValue(undefined);

      await model.deleteByLedgerRepoId(mockDb, 42);

      expect(mockDb.delete).toHaveBeenCalled();
      expect(mockDb.where).toHaveBeenCalled();
    });
  });
});
