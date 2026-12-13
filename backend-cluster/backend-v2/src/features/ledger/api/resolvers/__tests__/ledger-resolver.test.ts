import "reflect-metadata";
import { LedgerQueryResolver } from "../ledger-resolver.query";
import { LedgerMutationResolver } from "../ledger-resolver.mutation";
import { ILedgerWorkflow } from "@/features/ledger/workflow/ledger-workflow";
import { IContext } from "@/server/graphql/context";

/**
 * The resolvers are thin transport adapters: they resolve `userId` from context
 * and delegate to the injected workflow. These tests assert that delegation;
 * the behavioral coverage lives in `workflow/__tests__/ledger-workflow.test.ts`.
 */
describe("Ledger resolvers (delegation)", () => {
  const USER_ID = "user-123";
  const IDENTITY = {
    userId: USER_ID,
    method: "session",
    scopes: new Set<string>(),
  } as const;

  let workflow: jest.Mocked<ILedgerWorkflow>;
  let mutationResolver: LedgerMutationResolver;
  let queryResolver: LedgerQueryResolver;
  let ctx: IContext;
  /** Where `Ledger.isStarred` sits: under a query's `getLedger`. */
  const starInfo = {
    operation: { operation: "query" },
    path: { key: "isStarred", prev: { key: "getLedger", prev: undefined } },
    parentType: { name: "Ledger" },
    fieldName: "isStarred",
  } as never;

  beforeEach(() => {
    workflow = {
      getLegacyMetadata: jest.fn(),
      getLegacyJournal: jest.fn(),
      createLedger: jest.fn(),
      previewLedgerSetup: jest.fn(),
      updateLedger: jest.fn(),
      deleteLedger: jest.fn(),
      createLedgerFile: jest.fn(),
      updateLedgerFile: jest.fn(),
      deleteLedgerFile: jest.fn(),
      renameAccount: jest.fn(),
      renameLedgerFile: jest.fn(),
      revertLedgerCommit: jest.fn(),
      starLedger: jest.fn(),
      unstarLedger: jest.fn(),
      listLedgers: jest.fn(),
      listUserOwnedLedgers: jest.fn(),
      listUserOwnedLedgersWithDirectiveCounts: jest.fn(),
      searchLedgers: jest.fn(),
      getLedger: jest.fn(),
      getLedgerFile: jest.fn(),
      getLedgerDirContent: jest.fn(),
      getLedgerAttributes: jest.fn(),
      getLedgerOptions: jest.fn(),
      getLedgerFavaOptions: jest.fn(),
      getLedgerBcioOptions: jest.fn(),
      isLedgerStarred: jest.fn(),
      getLedgerMetadata: jest.fn(),
    };
    mutationResolver = new LedgerMutationResolver(workflow);
    queryResolver = new LedgerQueryResolver(workflow);
    ctx = {
      userId: USER_ID,
      identity: IDENTITY,
      platform: "web",
      getCurrentUserId: () => USER_ID,
      getCurrentIdentity: () => IDENTITY,
    } as unknown as IContext;
  });

  describe("LedgerMutationResolver", () => {
    it("createLedger delegates with identity + input", async () => {
      const input = { name: "ledger" };
      workflow.createLedger.mockResolvedValue({ id: "x" } as never);

      const result = await mutationResolver.createLedger(input as never, ctx);

      expect(workflow.createLedger).toHaveBeenCalledWith({
        identity: IDENTITY,
        input,
        platform: "web",
      });
      expect(result).toEqual({ id: "x" });
    });

    it("updateLedger delegates with identity + ledgerId + input", async () => {
      const input = { name: "new" };
      await mutationResolver.updateLedger("o/l", input as never, ctx);
      expect(workflow.updateLedger).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
        // w23-routine/m13/t002: the resolver folds the dry_run twin into dryRun,
        // off when both are missing.
        input: { ...input, dryRun: false },
      });
    });

    it("updateLedger folds the dry_run twin into dryRun", async () => {
      const input = { name: "new", dry_run: true };
      await mutationResolver.updateLedger("o/l", input as never, ctx);
      const call = workflow.updateLedger.mock.calls[0][0] as unknown as {
        input: Record<string, unknown>;
      };
      expect(call.input).toMatchObject({ dryRun: true });
      expect(call.input).not.toHaveProperty("dry_run");
    });

    it("deleteLedger delegates with identity + ledgerId", async () => {
      await mutationResolver.deleteLedger("o/l", {}, ctx);
      expect(workflow.deleteLedger).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
        // w23-routine/m13/t003: the resolver folds the dry_run twin into dryRun,
        // off when both are missing.
        input: { dryRun: false },
      });
    });

    it("deleteLedger folds the dry_run twin into dryRun", async () => {
      await mutationResolver.deleteLedger("o/l", { dry_run: true }, ctx);
      const call = workflow.deleteLedger.mock.calls[0][0] as unknown as {
        input: Record<string, unknown>;
      };
      expect(call.input).toMatchObject({ dryRun: true });
      expect(call.input).not.toHaveProperty("dry_run");
    });

    it("createLedgerFile delegates", async () => {
      const input = { path: "a.bean", content: "x" };
      await mutationResolver.createLedgerFile("o/l", input as never, ctx);
      expect(workflow.createLedgerFile).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
        input,
        platform: "web",
      });
    });

    it("updateLedgerFile delegates", async () => {
      const input = { path: "a.bean", content: "x", sha: "s" };
      await mutationResolver.updateLedgerFile("o/l", input as never, ctx);
      expect(workflow.updateLedgerFile).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
        input,
        platform: "web",
      });
    });

    it("deleteLedgerFile delegates", async () => {
      const input = { path: "a.bean", sha: "s" };
      await mutationResolver.deleteLedgerFile("o/l", input as never, ctx);
      expect(workflow.deleteLedgerFile).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
        // w31-routine/505: the resolver folds the remove_includes twin into
        // removeIncludes, off when both are missing.
        input: { ...input, removeIncludes: false },
      });
    });

    // w23-routine/m3/t002: the MCP spelling reaches the workflow as `message`, never
    // as a stray `description` key.
    it("deleteLedgerFile maps description to the workflow message", async () => {
      const input = { path: "a.bean", sha: "s", description: "prune" };
      await mutationResolver.deleteLedgerFile("o/l", input as never, ctx);
      const call = workflow.deleteLedgerFile.mock.calls[0][0] as unknown as {
        input: Record<string, unknown>;
      };
      expect(call.input).toEqual({
        path: "a.bean",
        sha: "s",
        message: "prune",
        removeIncludes: false,
      });
      expect(call.input).not.toHaveProperty("description");
    });

    // w31-routine/505: the MCP spelling reaches the workflow as `removeIncludes`,
    // never as a stray `remove_includes` key.
    it("deleteLedgerFile folds the remove_includes twin into removeIncludes", async () => {
      const input = { path: "a.bean", sha: "s", remove_includes: true };
      await mutationResolver.deleteLedgerFile("o/l", input as never, ctx);
      const call = workflow.deleteLedgerFile.mock.calls[0][0] as unknown as {
        input: Record<string, unknown>;
      };
      expect(call.input).toMatchObject({ removeIncludes: true });
      expect(call.input).not.toHaveProperty("remove_includes");
    });

    // w23-routine/233: the workflow's verdict reaches the response flat, as REST's.
    const verdict = {
      errorsBefore: 1,
      errorsAfter: 1,
      newErrors: [],
      valid: true,
    };

    it("renameLedgerFile delegates and flattens the workflow's verdict", async () => {
      const input = { oldPath: "a", newPath: "b" };
      workflow.renameLedgerFile.mockResolvedValue({
        message: "Renamed",
        validation: verdict,
      } as never);
      const result = await mutationResolver.renameLedgerFile(
        "o/l",
        input as never,
        ctx,
      );
      expect(result).toEqual({ message: "Renamed", ...verdict });
      expect(workflow.renameLedgerFile).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
        // w23-routine/m9/t002: the resolver folds the dry_run twin into dryRun,
        // off when both are missing.
        input: { ...input, dryRun: false },
      });
    });

    it("renameLedgerFile folds the dry_run twin into dryRun", async () => {
      const input = { oldPath: "a", newPath: "b", dry_run: true };
      workflow.renameLedgerFile.mockResolvedValue({
        validation: verdict,
      } as never);
      await mutationResolver.renameLedgerFile("o/l", input as never, ctx);
      const call = workflow.renameLedgerFile.mock.calls[0][0] as unknown as {
        input: Record<string, unknown>;
      };
      expect(call.input).toMatchObject({ dryRun: true });
      expect(call.input).not.toHaveProperty("dry_run");
    });

    it("starLedger / unstarLedger delegate", async () => {
      await mutationResolver.starLedger("o/l", ctx);
      expect(workflow.starLedger).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
      });
      await mutationResolver.unstarLedger("o/l", ctx);
      expect(workflow.unstarLedger).toHaveBeenCalledWith({
        identity: IDENTITY,
        ledgerId: "o/l",
      });
    });
  });

  describe("LedgerQueryResolver", () => {
    it("listLedgers / listUserOwnedLedgers / searchLedgers delegate with identity + args", async () => {
      const args = { page: 1, limit: 10 };
      await queryResolver.listLedgers(args, ctx);
      expect(workflow.listLedgers).toHaveBeenCalledWith({
        identity: IDENTITY,
        args,
      });

      await queryResolver.listUserOwnedLedgers(args, ctx);
      expect(workflow.listUserOwnedLedgers).toHaveBeenCalledWith({
        identity: IDENTITY,
        args,
      });

      const searchArgs = { q: "x" };
      await queryResolver.searchLedgers(searchArgs, ctx);
      expect(workflow.searchLedgers).toHaveBeenCalledWith({
        identity: IDENTITY,
        args: searchArgs,
      });
    });

    it("getLedger passes the optional resolved identity", async () => {
      await queryResolver.getLedger("o/l", ctx);
      expect(workflow.getLedger).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
      });
    });

    it("getLedgerFile / getLedgerDirContent delegate", async () => {
      const fileArgs = { path: "main.bean" };
      await queryResolver.getLedgerFile("o/l", fileArgs, ctx);
      expect(workflow.getLedgerFile).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
        args: fileArgs,
      });

      const dirArgs = { dirPath: "/" };
      await queryResolver.getLedgerDirContent("o/l", dirArgs, ctx);
      expect(workflow.getLedgerDirContent).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
        args: dirArgs,
      });
    });

    it("field resolvers delegate using ledger.id + resolved identity", async () => {
      const ledger = { id: "o/l" } as never;
      await queryResolver.attributes(ledger, ctx);
      expect(workflow.getLedgerAttributes).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
      });

      await queryResolver.options(ledger, ctx);
      expect(workflow.getLedgerOptions).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
      });

      await queryResolver.favaOptions(ledger, ctx);
      expect(workflow.getLedgerFavaOptions).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
      });

      await queryResolver.bcioOptions(ledger, ctx);
      expect(workflow.getLedgerBcioOptions).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
      });

      await queryResolver.isStarred(ledger, ctx, starInfo);
      expect(workflow.isLedgerStarred).toHaveBeenCalledWith({
        ledgerId: "o/l",
        identity: IDENTITY,
      });
    });

    describe("field resolvers delegate ledger pins to the workflow PDP", () => {
      const pinnedCtx = {
        ...ctx,
        identity: {
          userId: USER_ID,
          method: "apikey",
          scopes: new Set(["ledger.read"]),
          ledgerScope: "o/l",
        },
      } as unknown as IContext;

      const fieldResolvers = [
        ["attributes", "getLedgerAttributes"],
        ["options", "getLedgerOptions"],
        ["favaOptions", "getLedgerFavaOptions"],
        ["bcioOptions", "getLedgerBcioOptions"],
      ] as const;

      it.each(fieldResolvers)(
        "%s passes the exact pinned identity",
        async (field, delegate) => {
          await queryResolver[field]({ id: "o/other" } as never, pinnedCtx);
          expect(workflow[delegate]).toHaveBeenCalledWith({
            ledgerId: "o/other",
            identity: pinnedCtx.identity,
          });
        },
      );

      it.each(fieldResolvers)("%s allows the pinned ledger", async (field) => {
        await expect(
          queryResolver[field]({ id: "o/l" } as never, pinnedCtx),
        ).resolves.not.toThrow();
      });

      it("leaves an unpinned caller alone", async () => {
        // `ctx` carries no identity at all — the anonymous public-ledger read
        // these fields have always allowed.
        await expect(
          queryResolver.attributes({ id: "o/other" } as never, ctx),
        ).resolves.not.toThrow();
      });

      it("passes star status and the pinned identity to the service PDP", async () => {
        await queryResolver.isStarred(
          { id: "o/other" } as never,
          pinnedCtx,
          starInfo,
        );
        expect(workflow.isLedgerStarred).toHaveBeenCalledWith({
          ledgerId: "o/other",
          identity: pinnedCtx.identity,
        });
      });
    });
  });
});
