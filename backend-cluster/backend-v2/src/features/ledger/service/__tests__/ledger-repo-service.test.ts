import { LedgerRepoService } from "../ledger-repo-service";
import { MCP_TOOLS } from "@/features/ai-agent/api/mcp-tools";
import { FavaApiError, FILE_EXISTS_HINT } from "@/foundation/fava";
import { BadUserInputError, OperationNotAllowedError } from "@/shared/errors";
import { authorizeLedger } from "@/features/ledger/utils/authorize-ledger";
import type { Identity } from "@/server/api/identity";

// Exercises this service's own behavior; authorizeLedger has its own suite.
jest.mock("@/features/ledger/utils/authorize-ledger", () => ({
  ...jest.requireActual("@/features/ledger/utils/authorize-ledger"),
  authorizeLedger: jest.fn(),
}));

const mockRepoGetAllCommits = jest.fn();
const mockGetLedgerDirContent = jest.fn();
const mockGetLedgerFilesContent = jest.fn();
const mockChangeLedgerFiles = jest.fn();
const mockGetLedgerSourceFiles = jest.fn();

const mockFavaApiClient = {
  repo: { repoGetAllCommits: mockRepoGetAllCommits },
  ledgers: {
    getLedgerDirContent: mockGetLedgerDirContent,
    getLedgerFilesContent: mockGetLedgerFilesContent,
    changeLedgerFiles: mockChangeLedgerFiles,
  },
  reports: { getLedgerSourceFiles: mockGetLedgerSourceFiles },
};

const mockFavaClientFactory = {
  getPublicApiClient: jest.fn().mockResolvedValue(mockFavaApiClient),
};

const LEDGER_ID = "testowner/testledger";
const USER_ID = "user-123";

const IDENTITY: Identity = {
  userId: USER_ID,
  method: "oauth",
  scopes: new Set(),
};

describe("LedgerRepoService", () => {
  let service: LedgerRepoService;

  beforeEach(() => {
    jest.clearAllMocks();
    // No include closure unless a case lists one (w31-routine/023).
    mockGetLedgerSourceFiles.mockReset();
    (authorizeLedger as jest.Mock).mockResolvedValue({
      ledgerRepoId: 1,
      ownerUserId: USER_ID,
    });
    service = new LedgerRepoService(mockFavaClientFactory as any, {} as any);
  });

  describe("getLatestCommit", () => {
    it("returns null when there are no commits", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: { success: true, data: [] },
      });

      const result = await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(result).toBeNull();
    });

    // w23-routine/047: an unknown branch read "Ledger resource not found".
    it("names the branch the ledger does not have", async () => {
      mockRepoGetAllCommits.mockRejectedValue(
        new FavaApiError("Not Found", 404, {
          success: false,
          error: "The target couldn't be found.",
        } as never),
      );

      await expect(
        service.getLatestCommit({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          branchName: "master",
        }),
      ).rejects.toMatchObject({
        category: "NOT_FOUND",
        message: "Branch with ID 'master' not found",
      });
    });

    it("keeps any other ledger failure as the ledger's", async () => {
      mockRepoGetAllCommits.mockRejectedValue(
        new FavaApiError("down", 503, {
          success: false,
          error: "down",
        } as never),
      );

      await expect(
        service.getLatestCommit({ ledgerId: LEDGER_ID, identity: IDENTITY }),
      ).rejects.toMatchObject({ category: "SERVICE_UNAVAILABLE" });
    });

    // w21/314: only the commit's own fields are read.
    it("asks Gitea for one commit without stats, verification or files", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: { success: true, data: [] },
      });

      await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(mockRepoGetAllCommits).toHaveBeenCalledWith(
        expect.any(String),
        expect.any(String),
        expect.objectContaining({
          limit: 1,
          stat: false,
          verification: false,
          files: false,
        }),
      );
    });

    it("maps commit fields to LatestCommitResult", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              sha: "abc123",
              commit: { message: "feat: add balance sheet" },
              author: {
                login: "alice",
                full_name: "Alice Smith",
                email: "alice@example.com",
              },
              committer: {
                login: "alice",
                full_name: "Alice Smith",
                email: "alice@example.com",
              },
              created: "2024-01-15T10:00:00Z",
            },
          ],
        },
      });

      const result = await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(result).toEqual({
        sha: "abc123",
        message: "feat: add balance sheet",
        author: {
          login: "alice",
          fullName: "Alice Smith",
          email: "alice@example.com",
        },
        committer: {
          login: "alice",
          fullName: "Alice Smith",
          email: "alice@example.com",
        },
        created: "2024-01-15T10:00:00Z",
      });
    });

    it("handles missing author/committer gracefully", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              sha: "def456",
              commit: { message: null },
              author: null,
              committer: null,
              created: null,
            },
          ],
        },
      });

      const result = await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(result).toEqual({
        sha: "def456",
        message: null,
        author: null,
        committer: null,
        created: null,
      });
    });

    it("defaults branchName to main and passes it as sha", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: { success: true, data: [] },
      });

      await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      expect(mockRepoGetAllCommits).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          sha: "main",
          limit: 1,
          stat: false,
          verification: false,
          files: false,
        },
      );
    });

    it("passes custom branchName as sha", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: { success: true, data: [] },
      });

      await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        branchName: "develop",
      });

      expect(mockRepoGetAllCommits).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          sha: "develop",
          limit: 1,
          stat: false,
          verification: false,
          files: false,
        },
      );
    });

    // w31-routine/047: Gitea treats an empty sha query parameter as the default branch,
    // and tab-only branchName strings bypass assertCommitRef, so explicit
    // empty or whitespace-only branchName values must be refused before any
    // Gitea call.
    it.each(["", "\t"])(
      "refuses empty or whitespace-only branchName=%j as BadUserInputError before calling Gitea",
      async (blankBranchName) => {
        mockRepoGetAllCommits.mockResolvedValue({
          data: { success: true, data: [] },
        });

        const failure = await service
          .getLatestCommit({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            branchName: blankBranchName,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          message: "branchName must not be empty",
          metadata: {
            field: "branchName",
            hint: expect.stringContaining("main"),
          },
        });
        expect(mockRepoGetAllCommits).not.toHaveBeenCalled();
      },
    );

    // w31-routine/062: line-break branchName refs must be refused upfront before any
    // Gitea call.
    it.each(["\n", "\r\n", "main\nfoo", ":/restore\nfoo"])(
      "refuses line-break branchName=%j as BadUserInputError before calling Gitea",
      async (badBranchName) => {
        mockRepoGetAllCommits.mockResolvedValue({
          data: { success: true, data: [] },
        });

        const failure = await service
          .getLatestCommit({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            branchName: badBranchName,
          })
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(BadUserInputError);
        expect(failure).toMatchObject({
          category: "BAD_USER_INPUT",
          message: expect.stringContaining(
            "branchName must not contain a line break",
          ),
          metadata: { field: "branchName", hint: expect.any(String) },
        });
        expect(mockRepoGetAllCommits).not.toHaveBeenCalled();
      },
    );

    it("propagates the identity's userId to the fava client factory", async () => {
      mockRepoGetAllCommits.mockResolvedValue({
        data: { success: true, data: [] },
      });

      await service.getLatestCommit({
        ledgerId: LEDGER_ID,
        identity: { ...IDENTITY, userId: "special-user" },
      });

      expect(mockFavaClientFactory.getPublicApiClient).toHaveBeenCalledWith(
        LEDGER_ID,
        "special-user",
      );
    });
  });

  describe("listDirContent", () => {
    it("authorizes as read", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.listDirContent({ ledgerId: LEDGER_ID, identity: IDENTITY });
      expect(authorizeLedger).toHaveBeenCalledWith(
        IDENTITY,
        LEDGER_ID,
        "ledger.files.read",
        expect.anything(),
      );
    });

    it("sorts directories before files, then alphabetically", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "z.bean",
              name: "z.bean",
              type: "file",
              size: 9,
              sha: "sz",
            },
            { path: "sub", name: "sub", type: "dir", size: 0, sha: "ss" },
            {
              path: "a.bean",
              name: "a.bean",
              type: "file",
              size: 4,
              sha: "sa",
              last_commit_sha: "c1",
              last_committer_date: "2026-08-18T22:59:09-07:00",
              last_author_date: "2026-08-17T09:30:00Z",
            },
          ],
        },
      });

      const result = await service.listDirContent({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
      });

      // w21/200: size, sha and the last commit travel with the listing;
      // w31-routine/395: so do that commit's dates, null when the listing has none.
      expect(result).toEqual([
        {
          path: "sub",
          name: "sub",
          type: "dir",
          size: 0,
          sha: "ss",
          lastCommitSha: null,
          lastCommitterDate: null,
          lastAuthorDate: null,
        },
        {
          path: "a.bean",
          name: "a.bean",
          type: "file",
          size: 4,
          sha: "sa",
          lastCommitSha: "c1",
          lastCommitterDate: "2026-08-18T22:59:09-07:00",
          lastAuthorDate: "2026-08-17T09:30:00Z",
        },
        {
          path: "z.bean",
          name: "z.bean",
          type: "file",
          size: 9,
          sha: "sz",
          lastCommitSha: null,
          lastCommitterDate: null,
          lastAuthorDate: null,
        },
      ]);
    });

    it("passes dirPath through to the fava call", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [{ path: "subdir/a.bean", name: "a.bean", type: "file" }],
        },
      });
      await service.listDirContent({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        dirPath: "subdir",
      });
      expect(mockGetLedgerDirContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { dir_path: "subdir" },
      );
    });

    it("allows an anonymous (undefined) identity through to authorizeLedger", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.listDirContent({
        ledgerId: LEDGER_ID,
        identity: undefined,
      });
      expect(authorizeLedger).toHaveBeenCalledWith(
        undefined,
        LEDGER_ID,
        "ledger.files.read",
        expect.anything(),
      );
      expect(mockFavaClientFactory.getPublicApiClient).toHaveBeenCalledWith(
        LEDGER_ID,
        undefined,
      );
    });
  });

  describe("getFilesContent", () => {
    it("authorizes as read and decodes base64 content", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "main.bean",
              sha: "sha1",
              content: Buffer.from("2024-01-01 open Assets:Cash").toString(
                "base64",
              ),
              encoding: "base64",
            },
          ],
        },
      });

      const result = await service.getFilesContent({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        paths: ["main.bean"],
      });

      expect(authorizeLedger).toHaveBeenCalledWith(
        IDENTITY,
        LEDGER_ID,
        "ledger.files.read",
        expect.anything(),
      );
      expect(result).toEqual([
        {
          path: "main.bean",
          sha: "sha1",
          content: "2024-01-01 open Assets:Cash",
        },
      ]);
    });

    it("refuses a directory rather than returning it as an empty file", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { path: "main.bean", type: "file", sha: "s1", content: "x" },
            { path: "FY2026", type: "dir", sha: "s2", content: null },
          ],
        },
      });

      await expect(
        service.getFilesContent({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          paths: ["main.bean", "FY2026"],
        }),
      ).rejects.toMatchObject({
        category: "BAD_USER_INPUT",
        message: "FY2026 is a directory, not a file",
      });
    });

    it("passes plain (non-base64) content through unchanged", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "a.bean",
              sha: "sha2",
              content: "plain text",
              encoding: null,
            },
          ],
        },
      });

      const result = await service.getFilesContent({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        paths: ["a.bean"],
      });

      expect(result[0].content).toBe("plain text");
    });

    it("de-duplicates requested paths before calling fava", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.getFilesContent({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        paths: ["a.bean", "a.bean", "b.bean"],
      });
      expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { files: ["a.bean", "b.bean"] },
      );
    });
  });

  describe("changeFiles", () => {
    const BLOB_SHA_1 = "a".repeat(40);
    const BLOB_SHA_2 = "b".repeat(40);

    it("authorizes as write, not read", async () => {
      mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "create", path: "new.bean", content: "Zm9v" },
        ],
        message: "add file",
      });
      expect(authorizeLedger).toHaveBeenCalledWith(
        IDENTITY,
        LEDGER_ID,
        "ledger.files.write",
        expect.anything(),
      );
    });

    it("denies the commit when authorizeLedger rejects, without calling fava", async () => {
      (authorizeLedger as jest.Mock).mockRejectedValueOnce(
        new Error("forbidden"),
      );
      await expect(
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [{ operation: "delete", path: "x.bean" }],
          message: "delete file",
        }),
      ).rejects.toThrow("forbidden");
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("runs a dry run through the same authorization and stops before the commit", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "create", path: "new.bean", content: "Zm9v" },
        ],
        message: "add file",
        dryRun: true,
      });
      expect(authorizeLedger).toHaveBeenCalledWith(
        IDENTITY,
        LEDGER_ID,
        "ledger.files.write",
        expect.anything(),
      );
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("refuses a dry-run create over a file that already exists", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [{ path: "main.bean", type: "file", sha: "s1", content: "" }],
        },
      });
      await expect(
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            { operation: "create", path: "new.bean", content: "Zm9v" },
            { operation: "create", path: "main.bean", content: "Zm9v" },
          ],
          message: "add files",
          dryRun: true,
        }),
      ).rejects.toMatchObject({
        category: "CONFLICT",
        message: expect.stringContaining("main.bean already exists"),
        metadata: { hint: FILE_EXISTS_HINT },
      });
      expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { files: ["new.bean", "main.bean"] },
      );
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    // w23-routine/217: the hint once told MCP callers to overwrite "with `replace`", a
    // word no published tool has. Every MCP tool it quotes must be one.
    it("only quotes MCP tools that tools/list publishes when a create hits an existing file", () => {
      const published = new Set(MCP_TOOLS.map((tool) => tool.name));
      const quoted = [...FILE_EXISTS_HINT.matchAll(/`(\w+LedgerFiles)`/gu)].map(
        (match) => match[1],
      );
      expect(quoted).toEqual(["updateLedgerFiles"]);
      for (const name of quoted) expect(published.has(name)).toBe(true);
      expect(FILE_EXISTS_HINT).not.toContain("replace");
    });

    it("lets a dry run create a path the same batch deletes first, checking only the delete's sha", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { path: "main.bean", type: "file", sha: BLOB_SHA_1, content: "" },
          ],
        },
      });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "delete", path: "main.bean", sha: BLOB_SHA_1 },
          { operation: "create", path: "main.bean", content: "Zm9v" },
        ],
        message: "recreate",
        dryRun: true,
      });
      expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { files: ["main.bean"] },
      );
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("reads nothing on an auth-only dry run with no operations", async () => {
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [],
        message: "",
        dryRun: true,
      });
      expect(mockFavaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
      expect(mockGetLedgerFilesContent).not.toHaveBeenCalled();
    });

    // w31-routine/075: SHA-less updates and deletes still target an existing file, so a
    // dry run must verify existence and file type instead of skipping the read.
    it.each(["update", "delete"] as const)(
      "refuses a dry-run %s without sha when the file does not exist",
      async (operation) => {
        mockGetLedgerDirContent.mockResolvedValue({
          data: { success: true, data: [] },
        });
        mockGetLedgerFilesContent.mockResolvedValue({
          data: { success: true, data: [] },
        });
        await expect(
          service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [
              {
                operation,
                path: "missing.bean",
                ...(operation === "update" ? { content: "; x\n" } : {}),
              },
            ],
            message: "missing",
            dryRun: true,
          }),
        ).rejects.toMatchObject({
          category: "NOT_FOUND",
          message: "File with ID 'missing.bean' not found",
        });
        expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          { files: ["missing.bean"] },
        );
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it.each(["update", "delete"] as const)(
      "refuses a dry-run %s without sha targeting a directory",
      async (operation) => {
        mockGetLedgerDirContent.mockResolvedValue({
          data: { success: true, data: [] },
        });
        mockGetLedgerFilesContent.mockResolvedValue({
          data: {
            success: true,
            data: [
              { path: "FY2026", type: "dir", sha: BLOB_SHA_1, content: null },
            ],
          },
        });
        await expect(
          service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [
              {
                operation,
                path: "FY2026",
                ...(operation === "update" ? { content: "; x\n" } : {}),
              },
            ],
            message: "dir",
            dryRun: true,
          }),
        ).rejects.toMatchObject({
          category: "BAD_USER_INPUT",
          message: "FY2026 is a directory, not a file",
          metadata: { field: "path" },
        });
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it.each(["update", "delete"] as const)(
      "accepts a dry-run %s without sha when the target file exists",
      async (operation) => {
        mockGetLedgerDirContent.mockResolvedValue({
          data: { success: true, data: [] },
        });
        mockGetLedgerFilesContent.mockResolvedValue({
          data: {
            success: true,
            data: [
              { path: "old.bean", type: "file", sha: BLOB_SHA_1, content: "" },
            ],
          },
        });
        await service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            {
              operation,
              path: "old.bean",
              ...(operation === "update" ? { content: "; x\n" } : {}),
            },
          ],
          message: "valid",
          dryRun: true,
        });
        expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
          "testowner",
          "testledger",
          { files: ["old.bean"] },
        );
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it("checks existence for delete-then-create without sha and allows recreating an existing file", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { path: "main.bean", type: "file", sha: BLOB_SHA_1, content: "" },
          ],
        },
      });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "delete", path: "main.bean" },
          { operation: "create", path: "main.bean", content: "; fresh\n" },
        ],
        message: "recreate",
        dryRun: true,
      });
      expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { files: ["main.bean"] },
      );
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("does not require a path created earlier in the same batch to pre-exist on dry run", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockGetLedgerFilesContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "create", path: "fresh.bean", content: "; a\n" },
          { operation: "update", path: "fresh.bean", content: "; b\n" },
        ],
        message: "create then update",
        dryRun: true,
      });
      expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { files: ["fresh.bean"] },
      );
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("still checks a later sha when an earlier update on the same path omitted sha", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            { path: "sub.bean", type: "file", sha: BLOB_SHA_2, content: "" },
          ],
        },
      });
      await expect(
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            { operation: "update", path: "sub.bean", content: "; a\n" },
            { operation: "delete", path: "sub.bean", sha: BLOB_SHA_1 },
          ],
          message: "stale later sha",
          dryRun: true,
        }),
      ).rejects.toMatchObject({
        category: "CONFLICT",
        message: expect.stringContaining("sub.bean changed since you read it"),
      });
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    // w1/219: the commit refuses an update or delete from a stale read, and
    // REST previewed one as valid.
    it.each(["update", "delete"] as const)(
      "refuses a dry-run %s whose sha is not the file's current one",
      async (operation) => {
        mockGetLedgerFilesContent.mockResolvedValue({
          data: {
            success: true,
            data: [
              { path: "sub.bean", type: "file", sha: BLOB_SHA_2, content: "" },
            ],
          },
        });
        await expect(
          service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [
              {
                operation,
                path: "sub.bean",
                sha: BLOB_SHA_1,
                ...(operation === "update" ? { content: "Zm9v" } : {}),
              },
            ],
            message: "stale",
            dryRun: true,
          }),
        ).rejects.toMatchObject({
          category: "CONFLICT",
          message: expect.stringContaining(
            "sub.bean changed since you read it",
          ),
          metadata: { hint: expect.stringContaining("readLedgerFiles") },
        });
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it("refuses a dry-run update of a file that is not there", async () => {
      mockGetLedgerFilesContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await expect(
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            {
              operation: "update",
              path: "gone.bean",
              sha: BLOB_SHA_1,
              content: "x",
            },
          ],
          message: "gone",
          dryRun: true,
        }),
      ).rejects.toMatchObject({ category: "NOT_FOUND" });
    });

    // w31-routine/066: malformed blob SHAs must fail upfront with BAD_USER_INPUT
    // without calling Gitea, on both dry-run and commit.
    it.each(["", "   ", "not-a-sha", "A".repeat(40), "a".repeat(39)])(
      "refuses malformed sha=%j on update and delete without calling Gitea",
      async (badSha) => {
        for (const operation of ["update", "delete"] as const) {
          for (const dryRun of [true, false]) {
            await expect(
              service.changeFiles({
                ledgerId: LEDGER_ID,
                identity: IDENTITY,
                operations: [
                  {
                    operation,
                    path: "sub.bean",
                    sha: badSha,
                    ...(operation === "update" ? { content: "; x\n" } : {}),
                  },
                ],
                message: "bad sha",
                dryRun,
              }),
            ).rejects.toMatchObject({
              category: "BAD_USER_INPUT",
              metadata: {
                field: "sha",
                hint: expect.stringContaining("readLedgerFiles"),
              },
            });
          }
        }
        expect(mockFavaClientFactory.getPublicApiClient).not.toHaveBeenCalled();
        expect(mockGetLedgerFilesContent).not.toHaveBeenCalled();
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it("lists a folder once however many new files share it (w23-routine/206)", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: Array.from({ length: 40 }, (_, i) => ({
          operation: "create" as const,
          path: `bulk/f${i}.bean`,
          content: "Zm9v",
        })),
        message: "bulk",
        dryRun: true,
      });
      // The root and `bulk` are each listed once, not once per file.
      expect(mockGetLedgerDirContent.mock.calls.length).toBeLessThanOrEqual(2);
    });

    it("previews a large batch without reading the folder or the batch again for each file", async () => {
      const size = 1_000;
      let reads = 0;
      const counted = <T extends object>(items: T[]): T[] =>
        new Proxy(items, {
          get(target, key, receiver) {
            if (typeof key === "string" && /^\d+$/.test(key)) reads += 1;
            return Reflect.get(target, key, receiver);
          },
        });
      const old = Array.from({ length: size }, (_, i) => ({
        path: `old${i}.bean`,
        name: `old${i}.bean`,
        type: "file",
        sha: BLOB_SHA_1,
      }));
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: counted(old) },
      });
      mockGetLedgerFilesContent.mockResolvedValue({
        data: { success: true, data: counted(old) },
      });
      const operations = counted([
        ...old.map(({ path, sha }) => ({
          operation: "delete" as const,
          path,
          sha,
        })),
        ...old.map((_, i) => ({
          operation: "create" as const,
          path: `new${i}.bean`,
          content: "",
        })),
      ]);
      const keys = jest.spyOn(String.prototype, "normalize");
      try {
        await service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations,
          message: "bulk",
          dryRun: true,
        });
        // A few passes over 4,000 items; one pass per item would be millions.
        expect(reads).toBeLessThan(40 * size);
        expect(keys.mock.calls.length).toBeLessThan(10 * size);
      } finally {
        keys.mockRestore();
      }
    });

    // w31-routine/085: case-, Unicode-, and invisible-character-colliding parent
    // folders in one batch must be refused upfront on dry-run and commit alike.
    it.each([
      [
        "Reports/q1.bean",
        "reports/q2.bean",
        "reports/q2.bean already exists as Reports",
      ],
      ["a/Sub/x.bean", "a/sub/y.bean", "a/sub/y.bean already exists as a/Sub"],
      [
        "Caf\u00e9/a.bean",
        "Cafe\u0301/b.bean",
        "Cafe\u0301/b.bean already exists as Caf\u00e9",
      ],
      [
        "dir\u200b/a.bean",
        "dir/b.bean",
        "dir/b.bean already exists as dir\u200b",
      ],
    ])(
      "refuses colliding parent folders %j and %j on dry-run and commit without calling Gitea (w31-routine/085)",
      async (first, second, expectedMessage) => {
        for (const dryRun of [true, false]) {
          await expect(
            service.changeFiles({
              ledgerId: LEDGER_ID,
              identity: IDENTITY,
              operations: [
                { operation: "create", path: first, content: "; a\n" },
                { operation: "create", path: second, content: "; b\n" },
              ],
              message: "create colliding folders",
              dryRun,
            }),
          ).rejects.toMatchObject({
            category: "CONFLICT",
            message: expect.stringContaining(expectedMessage),
            metadata: {
              hint: "macOS and Windows keep one of two names that differ only by letter case, accents or an invisible character.",
            },
          });
        }
        expect(mockGetLedgerDirContent).not.toHaveBeenCalled();
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it("still refuses file-vs-folder case-variant collision with file/folder conflict message (w31-routine/085)", async () => {
      await expect(
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            { operation: "create", path: "qa-dir", content: "; a\n" },
            { operation: "create", path: "QA-DIR/sub.bean", content: "; b\n" },
          ],
          message: "file vs folder",
          dryRun: true,
        }),
      ).rejects.toMatchObject({
        category: "CONFLICT",
        message: expect.stringContaining("would be both a file and a folder"),
      });
      expect(mockGetLedgerDirContent).not.toHaveBeenCalled();
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    // w31-routine/459: the host checks a commit against the tree it starts
    // from, where a file the same batch deletes still stands.
    it("refuses a path beneath a file the same batch deletes, on dry-run and commit", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: {
          success: true,
          data: [{ path: "acc", name: "acc", type: "file" }],
        },
      });
      for (const dryRun of [true, false]) {
        await expect(
          service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [
              { operation: "delete", path: "acc", sha: BLOB_SHA_1 },
              { operation: "create", path: "acc/x.bean", content: "; x\n" },
            ],
            message: "file to folder",
            dryRun,
          }),
        ).rejects.toMatchObject({
          category: "CONFLICT",
          message:
            "File conflict: acc/x.bean cannot be created: acc is a file, not a folder",
          metadata: { hint: expect.stringContaining("Delete it in one call") },
        });
      }
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("allows creating multiple files in the same new folder spelling (w31-routine/085)", async () => {
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });

      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "create", path: "Reports/q1.bean", content: "; a\n" },
          { operation: "create", path: "Reports/q2.bean", content: "; b\n" },
        ],
        message: "create quarterly files",
      });

      expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
    });

    it("refuses an unsafe path on a dry run exactly like the commit", async () => {
      await expect(
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            { operation: "create", path: "../escape.bean", content: "Zm9v" },
          ],
          message: "add file",
          dryRun: true,
        }),
      ).rejects.toThrow();
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });

    it("base64-encodes content for the ledger service and forwards the rest verbatim", async () => {
      mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          {
            operation: "update" as const,
            path: "main.bean",
            content: '2026-06-01 * "Caf\u00e9" "\u2014 caf\u00e9 au lait"\n',
            sha: BLOB_SHA_1,
          },
        ],
        message: "reconcile",
      });
      expect(mockChangeLedgerFiles).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          files: [
            {
              operation: "update",
              path: "main.bean",
              content: Buffer.from(
                '2026-06-01 * "Caf\u00e9" "\u2014 caf\u00e9 au lait"\n',
                "utf8",
              ).toString("base64"),
              sha: BLOB_SHA_1,
            },
          ],
          message: "reconcile",
        },
      );
    });

    it("leaves a delete alone — it carries no content to encode", async () => {
      mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          { operation: "delete", path: "gone.bean", sha: BLOB_SHA_1 },
        ],
        message: "delete file",
      });
      expect(mockChangeLedgerFiles).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        {
          files: [{ operation: "delete", path: "gone.bean", sha: BLOB_SHA_1 }],
          message: "delete file",
        },
      );
    });

    // w23-routine/m4/t001: deleting a file still `include`d breaks the load the way
    // rename refuses to — the delete refuses naming the includers, like
    // rename does, instead of committing a dangling include.
    describe("deleting an included file", () => {
      const dirWith = (entries: { path: string; type: string }[]) => {
        mockGetLedgerDirContent.mockResolvedValue({
          data: { success: true, data: entries },
        });
      };
      const contentsWith = (files: { path: string; content: string }[]) => {
        mockGetLedgerFilesContent.mockResolvedValue({
          data: {
            success: true,
            data: files.map(({ path, content }) => ({
              path,
              sha: "s1",
              content,
              encoding: null,
            })),
          },
        });
      };
      const attemptDelete = (path: string, extra: object = {}) =>
        service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [{ operation: "delete", path, ...extra }],
          message: "delete file",
        });

      it("refuses naming the file and its includers, without committing", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
        ]);
        contentsWith([
          {
            path: "main.bean",
            content: '2026-01-01 open Assets:Cash\ninclude "second.bean"\n',
          },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        await expect(attemptDelete("second.bean")).rejects.toThrow(
          /second\.bean is still included by main\.bean/,
        );
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      });

      it("refuses in a dry run exactly as the commit would", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
        ]);
        contentsWith([
          { path: "main.bean", content: 'include "second.bean"\n' },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        await expect(
          service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [{ operation: "delete", path: "second.bean" }],
            message: "delete file",
            dryRun: true,
          }),
        ).rejects.toThrow(/still included by main\.bean/);
      });

      // w31-routine/398: the caller's spelling of the one-call fix reaches the refusal.
      it("names the caller's removeIncludes flag as the fix", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
        ]);
        contentsWith([
          { path: "main.bean", content: 'include "second.bean"\n' },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        const refusal = await service
          .changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [{ operation: "delete", path: "second.bean" }],
            message: "delete file",
            removeIncludesFlag: "remove_includes",
          })
          .catch((error: unknown) => error);
        expect(refusal).toBeInstanceOf(BadUserInputError);
        expect((refusal as BadUserInputError).metadata).toMatchObject({
          field: "remove_includes",
          hint: expect.stringContaining("`remove_includes: true`"),
        });
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      });

      it("allows the delete when the same batch drops the include", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
        ]);
        contentsWith([
          { path: "main.bean", content: 'include "second.bean"\n' },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
        await service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            {
              operation: "update",
              path: "main.bean",
              content: "; no more include\n",
              sha: BLOB_SHA_1,
            },
            { operation: "delete", path: "second.bean" },
          ],
          message: "delete file",
        });
        expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
      });

      it("allows deleting a file nothing includes", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "other.bean", type: "file" },
        ]);
        contentsWith([
          { path: "main.bean", content: 'include "other.bean"\n' },
          { path: "other.bean", content: "; kept\n" },
        ]);
        mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
        await attemptDelete("lone.bean");
        expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
      });

      // w31-routine/097: an include-looking line inside a multiline string is narration text, not an include directive.
      it("ignores include-like lines inside multiline strings and still guards real includes after them", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "qa-sub.bean", type: "file" },
          { path: "real.bean", type: "file" },
        ]);
        contentsWith([
          {
            path: "main.bean",
            content: [
              '2026-08-30 * "Landlord" "Monthly rent',
              "include qa-sub.bean",
              "include 'qa-sub.bean'",
              'end of memo"',
              "  Expenses:Food:Groceries  1.00 USD",
              "  Assets:Bank:Checking",
              'include "real.bean"',
              "",
            ].join("\n"),
          },
          { path: "qa-sub.bean", content: "; disposable\n" },
          { path: "real.bean", content: "; real\n" },
        ]);
        mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
        await attemptDelete("qa-sub.bean");
        expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);

        await expect(attemptDelete("real.bean")).rejects.toThrow(
          /real\.bean is still included by main\.bean/,
        );
      });

      it("ignores glob includes — a file leaving a glob match breaks no load", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
        ]);
        contentsWith([
          { path: "main.bean", content: 'include "q-inc/*.bean"\n' },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
        await attemptDelete("q-inc/second.bean");
        expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
      });

      it("matches includes on resolved paths, not include text", async () => {
        dirWith([
          { path: "d/inc.bean", type: "file" },
          { path: "d/second.bean", type: "file" },
        ]);
        contentsWith([
          { path: "d/inc.bean", content: 'include "second.bean"\n' },
          { path: "d/second.bean", content: "; doomed\n" },
        ]);
        await expect(attemptDelete("d/second.bean")).rejects.toThrow(
          /still included by d\/inc\.bean/,
        );
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      });

      // w23-routine/m4/t006: one dangling delete vetoes the whole batch, and the
      // message reports every stranded file sorted, not just the first.
      it("refuses a batch with two dangling deletes naming both, sorted", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
          { path: "third.bean", type: "file" },
        ]);
        contentsWith([
          {
            path: "main.bean",
            content: 'include "second.bean"\ninclude "third.bean"\n',
          },
          { path: "second.bean", content: "; doomed\n" },
          { path: "third.bean", content: "; doomed\n" },
        ]);
        await expect(
          service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [
              { operation: "delete", path: "third.bean" },
              { operation: "delete", path: "second.bean" },
            ],
            message: "delete files",
          }),
        ).rejects.toThrow(
          "second.bean is still included by main.bean; " +
            "third.bean is still included by main.bean; drop the include",
        );
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      });

      // w23-routine/m4/t006: the documented escape path — drop the include in one
      // commit, delete in the next — works because the guard reads the
      // current tree on every call.
      it("allows dropping the include first and deleting in a later call", async () => {
        dirWith([
          { path: "main.bean", type: "file" },
          { path: "second.bean", type: "file" },
        ]);
        contentsWith([
          { path: "main.bean", content: 'include "second.bean"\n' },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
        await service.changeFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [
            {
              operation: "update",
              path: "main.bean",
              content: "; no more include\n",
              sha: BLOB_SHA_1,
            },
          ],
          message: "drop include",
        });
        // The second call sees the committed tree: the include is gone.
        contentsWith([
          { path: "main.bean", content: "; no more include\n" },
          { path: "second.bean", content: "; doomed\n" },
        ]);
        await attemptDelete("second.bean");
        expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(2);
      });

      // w31-routine/023: a non-`.bean` file the ledger loads includes as much as a
      // `.bean` file does; a text file it never loads does not.
      describe("includers the ledger loads that are not .bean files", () => {
        const tree = {
          "main.bean": 'include "qa/list.txt"\n',
          "qa/list.txt": 'include "y.bean"\n',
          "qa/y.bean": "; doomed\n",
          "notes.ldg": "; never loaded\n",
          "README.md": 'include "notes.ldg"\n',
        };
        beforeEach(() => {
          dirWith(Object.keys(tree).map((path) => ({ path, type: "file" })));
          // Only the paths asked for, so a file the guard never reads cannot
          // leak into the scan.
          mockGetLedgerFilesContent.mockImplementation(
            async (_o: string, _n: string, body: { files: string[] }) => ({
              data: {
                success: true,
                data: body.files.map((path) => ({
                  path,
                  sha: "s1",
                  content: tree[path as keyof typeof tree],
                  encoding: null,
                })),
              },
            }),
          );
          mockGetLedgerSourceFiles.mockResolvedValue({
            data: {
              success: true,
              data: ["main.bean", "qa/list.txt", "qa/y.bean"],
            },
          });
          mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
        });

        it("refuses deleting a file a loaded .txt still includes", async () => {
          await expect(attemptDelete("qa/y.bean")).rejects.toThrow(
            /^qa\/y\.bean is still included by qa\/list\.txt; drop/,
          );
          expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
        });

        it("allows the delete when the same batch drops the .txt include", async () => {
          await service.changeFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [
              {
                operation: "update",
                path: "qa/list.txt",
                content: "",
                sha: BLOB_SHA_1,
              },
              { operation: "delete", path: "qa/y.bean" },
            ],
            message: "delete file",
          });
          expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
        });

        it("ignores an include line in a file the ledger never loads", async () => {
          // README.md quotes `include "notes.ldg"`, but the ledger never
          // loads README.md, so nothing includes notes.ldg.
          await attemptDelete("notes.ldg");
          expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
          expect(mockGetLedgerFilesContent.mock.calls[0]?.[2]).toEqual({
            files: ["main.bean", "qa/list.txt", "qa/y.bean"],
          });
        });

        it("still guards .bean includers when the closure cannot be read", async () => {
          mockGetLedgerSourceFiles.mockRejectedValue(new Error("down"));
          await expect(attemptDelete("qa/list.txt")).rejects.toThrow(
            /qa\/list\.txt is still included by main\.bean/,
          );
          // Without the closure the guard is the `.bean` scan it was.
          await attemptDelete("qa/y.bean");
          expect(mockChangeLedgerFiles).toHaveBeenCalledTimes(1);
        });
      });

      // w23-routine/m4/t006: when the guard cannot list the tree it fails closed —
      // a delete never commits on an unread tree — with the guard's
      // operation label, not a bare Fava error.
      it("translates a guard list failure instead of deleting blind", async () => {
        mockGetLedgerDirContent.mockResolvedValue({
          data: { success: false },
        });
        await expect(attemptDelete("second.bean")).rejects.toThrow(
          OperationNotAllowedError,
        );
        await expect(attemptDelete("second.bean")).rejects.toThrow(
          /list ledger files for delete guard/,
        );
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      });
    });

    it("round-trips text a caller read back through a write (w2/011)", async () => {
      // The regression: REST `PUT …/files/{path}` forwarded the request body
      // verbatim and Gitea refused it as illegal base64, while the MCP edit
      // tool encoded first and worked. Reading, editing and writing back is
      // the flow both surfaces perform, so it is the one asserted.
      mockChangeLedgerFiles.mockResolvedValue({ data: { success: true } });
      const text = 'option "title" "My \u00c6ther Ledger"\n';
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: "main.bean",
              content: Buffer.from(text, "utf8").toString("base64"),
              encoding: "base64",
              sha: BLOB_SHA_1,
            },
          ],
        },
      });
      const [file] = await service.getFilesContent({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        paths: ["main.bean"],
      });
      expect(file.content).toBe(text);

      await service.changeFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          {
            operation: "update" as const,
            path: "main.bean",
            content: file.content,
            sha: file.sha,
          },
        ],
        message: "retitle",
      });
      const sent = mockChangeLedgerFiles.mock.calls.at(-1)![2];
      expect(
        Buffer.from(sent.files[0].content, "base64").toString("utf8"),
      ).toBe(text);
    });
  });

  // w31-routine/149: an account rename moves the statements in its documents folder,
  // PDFs included, in the commit that rewrites the ledger files.
  describe("changeGeneratedFiles with a move", () => {
    const PDF = Buffer.from([0x25, 0x50, 0x44, 0x46, 0xff, 0x00, 0xfe, 0x0a]);
    const FROM = "docs/Assets/Bank/Checking/2026-08-15.statement.pdf";
    const TO = "docs/Assets/Bank/Main/2026-08-15.statement.pdf";
    const move = {
      operation: "move" as const,
      path: TO,
      from_path: FROM,
      sha: "a".repeat(40),
    };

    beforeEach(() => {
      // An empty tree: no includer can stop the delete.
      mockGetLedgerDirContent.mockResolvedValue({
        data: { success: true, data: [] },
      });
      mockChangeLedgerFiles.mockResolvedValue({
        data: { success: true, data: { commit: "c0ffee" } },
      });
    });

    const sourceRead = (sha: string) =>
      mockGetLedgerFilesContent.mockResolvedValue({
        data: {
          success: true,
          data: [
            {
              path: FROM,
              type: "file",
              content: PDF.toString("base64"),
              encoding: "base64",
              sha,
            },
          ],
        },
      });

    it("creates the new path from the bytes read and deletes the old one at its sha, beside the text updates", async () => {
      sourceRead(move.sha);
      const result = await service.changeGeneratedFiles({
        ledgerId: LEDGER_ID,
        identity: IDENTITY,
        operations: [
          {
            operation: "update",
            path: "main.bean",
            content: "2026-01-01 open Assets:Bank:Main\n",
            sha: "b".repeat(40),
          },
          move,
        ],
        message: "Rename Assets:Bank:Checking to Assets:Bank:Main",
      });
      expect(result).toEqual({ commit: "c0ffee" });
      expect(mockGetLedgerFilesContent).toHaveBeenCalledWith(
        "testowner",
        "testledger",
        { files: [FROM] },
      );
      const sent = mockChangeLedgerFiles.mock.calls.at(-1)![2];
      expect(sent.files).toEqual([
        {
          operation: "update",
          path: "main.bean",
          content: Buffer.from(
            "2026-01-01 open Assets:Bank:Main\n",
            "utf8",
          ).toString("base64"),
          sha: "b".repeat(40),
        },
        { operation: "create", path: TO, content: PDF.toString("base64") },
        { operation: "delete", path: FROM, sha: move.sha },
      ]);
      expect(Buffer.from(sent.files[1].content, "base64")).toEqual(PDF);
    });

    it.each([
      ["changed since it was listed", () => sourceRead("c".repeat(40))],
      [
        "gone",
        () =>
          mockGetLedgerFilesContent.mockResolvedValue({
            data: { success: true, data: [] },
          }),
      ],
    ])(
      "refuses the whole batch when the source is %s, writing nothing",
      async (_case, arrange) => {
        arrange();
        await expect(
          service.changeGeneratedFiles({
            ledgerId: LEDGER_ID,
            identity: IDENTITY,
            operations: [move],
            message: "Rename",
          }),
        ).rejects.toMatchObject({
          category: "CONFLICT",
          message: expect.stringContaining(`${FROM} changed since it was read`),
        });
        expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
      },
    );

    it("refuses moving the entry point before reading anything", async () => {
      await expect(
        service.changeGeneratedFiles({
          ledgerId: LEDGER_ID,
          identity: IDENTITY,
          operations: [{ ...move, from_path: "main.bean" }],
          message: "Rename",
        }),
      ).rejects.toBeInstanceOf(BadUserInputError);
      expect(mockGetLedgerFilesContent).not.toHaveBeenCalled();
      expect(mockChangeLedgerFiles).not.toHaveBeenCalled();
    });
  });
});
