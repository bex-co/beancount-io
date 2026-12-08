import "reflect-metadata";
import { getMetadataStorage } from "type-graphql";
import { LedgerAccountQueryResolver } from "../ledger-account-resolver.query";
import type { ILedgerAccountService } from "@/features/ledger/service/ledger-account-service";
import type { IContext } from "@/server/graphql/context";
import type { Identity } from "@/server/api/identity";

const IDENTITY: Identity = {
  userId: "user-123",
  method: "oauth",
  scopes: new Set(),
};

jest.mock("@/shared/str", () => ({
  parseLedgerId: jest.fn().mockReturnValue({
    ledgerOwner: "testuser",
    ledgerName: "testrepo",
  }),
  createLedgerId: jest.fn().mockReturnValue("testuser/testrepo"),
}));

describe("LedgerAccountQueryResolver", () => {
  let queryResolver: LedgerAccountQueryResolver;
  let mockLedgerAccountService: jest.Mocked<ILedgerAccountService>;
  let mockContext: IContext;

  beforeEach(() => {
    jest.clearAllMocks();

    mockLedgerAccountService = {
      getAccounts: jest.fn(),
      getAccountsDetail: jest.fn(),
      getAccountDirectives: jest.fn(),
      getOpensUnder: jest.fn(),
      getClosesUnder: jest.fn(),
    };

    mockContext = {
      userId: "user-123",
      identity: IDENTITY,
      getCurrentUserId: jest.fn().mockReturnValue("user-123"),
    } as unknown as IContext;

    queryResolver = new LedgerAccountQueryResolver(mockLedgerAccountService);
  });

  describe("getLedgerAccounts", () => {
    it("should delegate to ledgerAccount.getAccounts with userId from context", async () => {
      mockLedgerAccountService.getAccounts.mockResolvedValue([
        "Assets:Bank:Checking",
        "Expenses:Food",
      ]);

      const result = await queryResolver.getLedgerAccounts(
        "dXNlci90ZXN0LWxlZGdlcg",
        "open",
        mockContext,
      );

      expect(mockLedgerAccountService.getAccounts).toHaveBeenCalledWith(
        "testuser",
        "testrepo",
        "open",
        IDENTITY,
      );
      expect(result).toEqual(["Assets:Bank:Checking", "Expenses:Food"]);
    });

    it("should pass undefined status when omitted", async () => {
      mockLedgerAccountService.getAccounts.mockResolvedValue([
        "Assets:Bank:Checking",
      ]);

      await queryResolver.getLedgerAccounts(
        "dXNlci90ZXN0LWxlZGdlcg",
        undefined,
        mockContext,
      );

      expect(mockLedgerAccountService.getAccounts).toHaveBeenCalledWith(
        "testuser",
        "testrepo",
        undefined,
        IDENTITY,
      );
    });
  });

  describe("getLedgerAccountDirectives", () => {
    it("should delegate to ledgerAccount.getAccountDirectives with userId from context", async () => {
      const mockDirectives = [
        {
          account: "Assets:Cash",
          openedAt: "2020-01-01",
          closedAt: undefined,
          balance: { USD: "100.00" },
          entryCount: 10,
          referenceCount: 11,
          entryHash: "hash-1",
          closeEntryHash: undefined,
          currencies: ["USD"],
        },
      ];
      mockLedgerAccountService.getAccountDirectives.mockResolvedValue(
        mockDirectives,
      );

      const result = await queryResolver.getLedgerAccountDirectives(
        "testuser/testrepo",
        mockContext,
      );

      expect(
        mockLedgerAccountService.getAccountDirectives,
      ).toHaveBeenCalledWith("testuser", "testrepo", IDENTITY);
      expect(result).toEqual(mockDirectives);
    });

    it("passes through the open directive's metadata", async () => {
      const withMeta = [
        {
          account: "Assets:Bank:Checking",
          openedAt: "2024-01-01",
          entryCount: 3,
          referenceCount: 2,
          entryHash: "hash-1",
          meta: { "cash-flow-role": "cash", priority: 1, active: true },
          currencies: [],
        },
      ];
      mockLedgerAccountService.getAccountDirectives.mockResolvedValue(withMeta);

      const result = await queryResolver.getLedgerAccountDirectives(
        "testuser/testrepo",
        mockContext,
      );

      expect(result).toEqual(withMeta);
    });

    // w23-routine/148: the field reads like a directive count; the schema says
    // postings, matching the REST/MCP description.
    it("documents entryCount as postings, not directives", () => {
      const metadata = getMetadataStorage();
      const entryCount = metadata.fields.find(
        (field) => field.name === "entryCount",
      );
      expect(entryCount?.description).toContain("Postings on this account");
    });

    // w0/m13: the same words as the REST/MCP `account-directives` read.
    it("documents currencies as the open directive's, empty for any currency", () => {
      const currencies = getMetadataStorage().fields.find(
        (field) =>
          field.target.name === "LedgerAccountItem" &&
          field.name === "currencies",
      );
      expect(currencies?.description).toContain(
        "currencies the account's open directive allows",
      );
      expect(currencies?.description).toContain(
        "the account takes any currency",
      );
    });
  });
});
