import { LedgerCollaboratorsWorkflow } from "../ledger-collaborators-workflow";
import { FavaApiError } from "@/foundation/fava";
import type { NotFoundError } from "@/shared/errors";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
} from "@/server/api/authorization";

const identity = {
  userId: "usr_admin",
  method: "session",
  scopes: new Set<string>(),
} as const;
const ledgerId = "owner/main";

describe("LedgerCollaboratorsWorkflow authorization", () => {
  const getPublicApiClient = jest.fn();
  const getApiContext = jest.fn();
  const getAdminClient = jest.fn();
  const authorizeOrThrow = jest.fn();
  const listLedgerCollaborators = jest.fn();
  const getLedgerCollaboratorPermission = jest.fn();
  const addOrUpdateLedgerCollaborator = jest.fn();
  const deleteLedgerCollaborator = jest.fn();
  let workflow: LedgerCollaboratorsWorkflow;

  beforeEach(() => {
    jest.clearAllMocks();
    authorizeOrThrow.mockResolvedValue({ allowed: true });
    listLedgerCollaborators.mockResolvedValue({
      data: { success: true, data: [] },
    });
    getLedgerCollaboratorPermission.mockResolvedValue({
      data: {
        success: true,
        data: { permission: "write", role_name: "Write" },
      },
    });
    addOrUpdateLedgerCollaborator.mockResolvedValue({
      data: { success: true },
    });
    deleteLedgerCollaborator.mockResolvedValue({
      data: { success: true },
    });
    const favaApiClient = {
      collaborators: {
        listLedgerCollaborators,
        getLedgerCollaboratorPermission,
        addOrUpdateLedgerCollaborator,
        deleteLedgerCollaborator,
      },
    };
    getPublicApiClient.mockResolvedValue(favaApiClient);
    getApiContext.mockResolvedValue({
      favaApiClient,
      favaUser: { username: "admin" },
    });
    getAdminClient.mockReturnValue(favaApiClient);
    workflow = new LedgerCollaboratorsWorkflow(
      { getPublicApiClient, getApiContext, getAdminClient } as never,
      {} as never,
      { authorizeOrThrow } as never,
      {
        user: { getUserByUsername: jest.fn().mockResolvedValue(null) },
      } as never,
      {} as never,
      jest.fn(),
    );
  });

  it.each([
    [
      AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LIST,
      () => workflow.listCollaborators({ identity, ledgerId }),
    ],
    [
      AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_PERMISSION_READ,
      () =>
        workflow.getCollaboratorPermission({
          identity,
          ledgerId,
          collaborator: "reader",
        }),
    ],
    [
      AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_UPDATE,
      () =>
        workflow.addOrUpdateCollaborator({
          identity,
          ledgerId,
          collaborator: "reader",
          permission: "read",
        }),
    ],
    [
      AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_DELETE,
      () =>
        workflow.deleteCollaborator({
          identity,
          ledgerId,
          collaborator: "reader",
        }),
    ],
    [
      AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LEAVE,
      () => workflow.leaveLedger({ identity, ledgerId }),
    ],
  ] as const)(
    "denies %s before client provisioning, quotas, or Gitea mutations",
    async (action, invoke) => {
      authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(invoke()).rejects.toThrow("denied");
      expect(authorizeOrThrow).toHaveBeenCalledWith({
        principal: identity,
        action,
        resource: ledgerResource(ledgerId),
      });
      expect(getPublicApiClient).not.toHaveBeenCalled();
      expect(getApiContext).not.toHaveBeenCalled();
      expect(getAdminClient).not.toHaveBeenCalled();
      expect(listLedgerCollaborators).not.toHaveBeenCalled();
      expect(getLedgerCollaboratorPermission).not.toHaveBeenCalled();
      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
      expect(deleteLedgerCollaborator).not.toHaveBeenCalled();
    },
  );

  // w23-routine/038: the host answers an out-of-range page or limit with its own.
  it.each([
    [1, 51],
    [0, 10],
    [1, 2.5],
  ])(
    "refuses page %p and limit %p before the decision or the host",
    async (page, limit) => {
      await expect(
        workflow.listCollaborators({ identity, ledgerId, page, limit }),
      ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
      expect(authorizeOrThrow).not.toHaveBeenCalled();
      expect(listLedgerCollaborators).not.toHaveBeenCalled();
    },
  );

  it("keeps collaborator reads behind the decision and preserves paging", async () => {
    await expect(
      workflow.listCollaborators({ identity, ledgerId, page: 3, limit: 20 }),
    ).resolves.toEqual([]);
    expect(authorizeOrThrow.mock.invocationCallOrder[0]).toBeLessThan(
      getPublicApiClient.mock.invocationCallOrder[0],
    );
    expect(listLedgerCollaborators).toHaveBeenCalledWith("owner", "main", {
      page: 3,
      limit: 20,
    });
  });

  it("preserves self-leave through the current user's source username", async () => {
    await expect(workflow.leaveLedger({ identity, ledgerId })).resolves.toEqual(
      {
        success: true,
        message: "Removed self from repository successfully",
        // w23-routine/m13/t004: commits echo the flag off with no preview.
        dryRun: false,
      },
    );
    expect(deleteLedgerCollaborator).toHaveBeenCalledWith(
      "owner",
      "main",
      "admin",
    );
  });

  it("translates Gitea's unknown-user error into No such user", async () => {
    addOrUpdateLedgerCollaborator.mockRejectedValueOnce(
      new Error("user does not exist [uid: 0, name: ghost]"),
    );
    await expect(
      workflow.addOrUpdateCollaborator({
        identity,
        ledgerId,
        collaborator: "ghost",
        permission: "read",
      }),
    ).rejects.toMatchObject({
      name: "BadUserInputError",
      category: "BAD_USER_INPUT",
      message: "No such user: ghost",
    });
  });

  it("translates Gitea's unknown-user error on delete, and nothing else", async () => {
    deleteLedgerCollaborator.mockRejectedValueOnce(
      new Error("user does not exist [uid: 0, name: ghost]"),
    );
    await expect(
      workflow.deleteCollaborator({
        identity,
        ledgerId,
        collaborator: "ghost",
      }),
    ).rejects.toMatchObject({
      name: "BadUserInputError",
      category: "BAD_USER_INPUT",
      message: "No such user: ghost",
    });
    deleteLedgerCollaborator.mockRejectedValueOnce(new Error("upstream down"));
    await expect(
      workflow.deleteCollaborator({
        identity,
        ledgerId,
        collaborator: "ghost",
      }),
    ).rejects.toThrow("upstream down");
  });

  // w31-routine/010: the read answers only for the owner and collaborators, and
  // whether the account exists must not show (docs/mcp.md "Resources").
  it.each([
    [
      "an account that is not a collaborator",
      new FavaApiError("Collaborator 'ghost' not found", 404, {
        success: false,
        error: "Collaborator 'ghost' not found",
      }),
    ],
    [
      "a name no account has",
      new FavaApiError("user does not exist [uid: 0, name: ghost]", 422, {
        success: false,
        error: "user does not exist [uid: 0, name: ghost]",
      }),
    ],
  ])(
    "answers a permission read for %s as the same NOT_FOUND",
    async (_case, upstream) => {
      getLedgerCollaboratorPermission.mockRejectedValueOnce(upstream);
      const refusal = await workflow
        .getCollaboratorPermission({
          identity,
          ledgerId,
          collaborator: "ghost",
        })
        .catch((error: unknown) => error);
      expect(refusal).toMatchObject({
        name: "NotFoundError",
        category: "NOT_FOUND",
        message: "Collaborator 'ghost' not found",
      });
      expect((refusal as NotFoundError).metadata?.hint).toContain(
        "`beancount://{owner}/{name}/collaborators`",
      );
    },
  );

  it.each([
    [503, "SERVICE_UNAVAILABLE"],
    [500, "SERVICE_UNAVAILABLE"],
    [403, "FORBIDDEN"],
  ])(
    "maps any other upstream %p on a permission read to %s instead of rethrowing it raw",
    async (status, category) => {
      getLedgerCollaboratorPermission.mockRejectedValueOnce(
        new FavaApiError("upstream down", status, {
          success: false,
          error: "upstream down",
        }),
      );
      await expect(
        workflow.getCollaboratorPermission({
          identity,
          ledgerId,
          collaborator: "ghost",
        }),
      ).rejects.toMatchObject({ category });
    },
  );

  it.each(["", "   ", "a\u0000b"])(
    "refuses a blank or NUL collaborator name %j on update, delete and permission read before any upstream work",
    async (collaborator) => {
      await expect(
        workflow.addOrUpdateCollaborator({
          identity,
          ledgerId,
          collaborator,
          permission: "read",
        }),
      ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
      await expect(
        workflow.deleteCollaborator({ identity, ledgerId, collaborator }),
      ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
      await expect(
        workflow.getCollaboratorPermission({
          identity,
          ledgerId,
          collaborator,
        }),
      ).rejects.toMatchObject({ category: "BAD_USER_INPUT" });
      expect(getPublicApiClient).not.toHaveBeenCalled();
      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
      expect(deleteLedgerCollaborator).not.toHaveBeenCalled();
      expect(getLedgerCollaboratorPermission).not.toHaveBeenCalled();
    },
  );

  // w31-routine/550: GraphQL delivers permission as an unvalidated String.
  it.each(["superadmin", "READ", "", "   ", "read\u0000"])(
    "refuses invalid permission %j on preview and commit before authorization or upstream calls",
    async (bad) => {
      for (const input of [undefined, { dryRun: false }, { dryRun: true }]) {
        await expect(
          workflow.addOrUpdateCollaborator({
            identity,
            ledgerId,
            collaborator: "newbie",
            permission: bad as never,
            input,
          }),
        ).rejects.toMatchObject({
          name: "BadUserInputError",
          category: "BAD_USER_INPUT",
          metadata: {
            field: "permission",
            hint: expect.stringMatching(/read.*write.*admin/),
          },
        });
      }
      expect(authorizeOrThrow).not.toHaveBeenCalled();
      expect(getPublicApiClient).not.toHaveBeenCalled();
      expect(listLedgerCollaborators).not.toHaveBeenCalled();
      expect(getLedgerCollaboratorPermission).not.toHaveBeenCalled();
      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
    },
  );

  it.each([undefined, null])(
    "treats %p permission as the repository default on preview and commit",
    async (permission) => {
      const preview = await workflow.addOrUpdateCollaborator({
        identity,
        ledgerId,
        collaborator: "newbie",
        permission,
        input: { dryRun: true },
      });
      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
      expect(preview).toMatchObject({
        success: true,
        dryRun: true,
        preview: {
          collaborator: "newbie",
          current: null,
          requested: null,
          warnings: [
            "This would add newbie to owner/main with the repository default access.",
            "If newbie names no known user, applying this would fail.",
          ],
        },
      });

      const commit = await workflow.addOrUpdateCollaborator({
        identity,
        ledgerId,
        collaborator: "newbie",
        permission,
      });
      expect(commit).toMatchObject({ success: true, dryRun: false });
      expect(addOrUpdateLedgerCollaborator).toHaveBeenCalledWith(
        "owner",
        "main",
        "newbie",
        { permission: null },
      );
    },
  );

  it("rethrows other collaborator-update failures unchanged", async () => {
    addOrUpdateLedgerCollaborator.mockRejectedValueOnce(
      new Error("team is full"),
    );
    await expect(
      workflow.addOrUpdateCollaborator({
        identity,
        ledgerId,
        collaborator: "ghost",
        permission: "read",
      }),
    ).rejects.toThrow("team is full");
  });

  it("echoes dryRun:false and no preview on a set commit", async () => {
    const result = await workflow.addOrUpdateCollaborator({
      identity,
      ledgerId,
      collaborator: "newbie",
      permission: "read",
    });

    expect(result.dryRun).toBe(false);
    expect(result.preview).toBeUndefined();
  });

  it("echoes dryRun:false and no preview on a remove commit", async () => {
    const result = await workflow.deleteCollaborator({
      identity,
      ledgerId,
      collaborator: "reader",
    });

    expect(result.dryRun).toBe(false);
    expect(result.preview).toBeUndefined();
  });

  it("renders a new grant and grants nothing on a set preview", async () => {
    const result = await workflow.addOrUpdateCollaborator({
      identity,
      ledgerId,
      collaborator: "newbie",
      permission: "read",
      input: { dryRun: true },
    });

    expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
    expect(result.dryRun).toBe(true);
    expect(result.preview).toMatchObject({
      collaborator: "newbie",
      current: null,
      requested: "read",
    });
    expect(result.preview?.warnings).toEqual([
      "This would add newbie to owner/main with read access.",
      "If newbie names no known user, applying this would fail.",
    ]);
  });

  it("renders a permission change on a set preview for a member", async () => {
    listLedgerCollaborators.mockResolvedValueOnce({
      data: { success: true, data: [{ login: "reader" }] },
    });

    const result = await workflow.addOrUpdateCollaborator({
      identity,
      ledgerId,
      collaborator: "reader",
      permission: "admin",
      input: { dryRun: true },
    });

    expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
    expect(result.preview).toMatchObject({
      collaborator: "reader",
      current: "write",
      requested: "admin",
    });
    expect(result.preview?.warnings).toEqual([
      "This would change reader's access to owner/main from write to admin.",
    ]);
  });

  // w31-routine/415: a self-hosted stack puts every account on the unlimited top
  // tier. The commit skips the member list there, but a preview still needs
  // it to tell a permission change from a new grant.
  describe("on a self-hosted stack, where every plan is unlimited", () => {
    const original = process.env.SELF_HOST;
    beforeEach(() => {
      process.env.SELF_HOST = "true";
      listLedgerCollaborators.mockResolvedValue({
        data: { success: true, data: [{ login: "owner" }, { login: "bob" }] },
      });
      getLedgerCollaboratorPermission.mockResolvedValue({
        data: { success: true, data: { permission: "read" } },
      });
    });
    afterEach(() => {
      if (original === undefined) delete process.env.SELF_HOST;
      else process.env.SELF_HOST = original;
    });
    const preview = (collaborator: string) =>
      workflow.addOrUpdateCollaborator({
        identity,
        ledgerId,
        collaborator,
        permission: "write",
        input: { dryRun: true },
      });

    it("renders an existing collaborator's permission change, not a new grant", async () => {
      const result = await preview("bob");

      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
      expect(result.preview).toMatchObject({
        collaborator: "bob",
        current: "read",
        requested: "write",
      });
      expect(result.preview?.warnings).toEqual([
        "This would change bob's access to owner/main from read to write.",
      ]);
    });

    it("still renders a user with no grant as a new one", async () => {
      const result = await preview("carol");

      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
      expect(result.preview).toMatchObject({
        collaborator: "carol",
        current: null,
        requested: "write",
      });
      expect(result.preview?.warnings).toEqual([
        "This would add carol to owner/main with write access.",
        "If carol names no known user, applying this would fail.",
      ]);
    });

    it("commits without listing the members, as there is no limit to check", async () => {
      await expect(
        workflow.addOrUpdateCollaborator({
          identity,
          ledgerId,
          collaborator: "bob",
          permission: "write",
        }),
      ).resolves.toMatchObject({ success: true, dryRun: false });
      expect(listLedgerCollaborators).not.toHaveBeenCalled();
      expect(addOrUpdateLedgerCollaborator).toHaveBeenCalledTimes(1);
    });
  });

  it("renders the revocation and revokes nothing on a remove preview", async () => {
    const result = await workflow.deleteCollaborator({
      identity,
      ledgerId,
      collaborator: "reader",
      input: { dryRun: true },
    });

    expect(deleteLedgerCollaborator).not.toHaveBeenCalled();
    expect(result.dryRun).toBe(true);
    expect(result.preview).toMatchObject({
      collaborator: "reader",
      current: "write",
      requested: null,
    });
    expect(result.preview?.warnings).toEqual([
      "This would revoke reader's write access to owner/main.",
    ]);
  });

  it("says so when a remove preview cannot confirm current access", async () => {
    getLedgerCollaboratorPermission.mockRejectedValueOnce(
      new Error("upstream down"),
    );

    const result = await workflow.deleteCollaborator({
      identity,
      ledgerId,
      collaborator: "reader",
      input: { dryRun: true },
    });

    expect(deleteLedgerCollaborator).not.toHaveBeenCalled();
    expect(result.preview?.current).toBeNull();
    expect(result.preview?.warnings).toEqual([
      "This would revoke reader's access to owner/main, but no current access could be confirmed — the removal may fail if they hold no grant.",
    ]);
  });

  it("renders the self-removal and stays put on a leave preview", async () => {
    const result = await workflow.leaveLedger({
      identity,
      ledgerId,
      input: { dryRun: true },
    });

    expect(deleteLedgerCollaborator).not.toHaveBeenCalled();
    expect(result.dryRun).toBe(true);
    expect(result.preview).toMatchObject({
      collaborator: "admin",
      current: "write",
      requested: null,
    });
    expect(result.preview?.warnings).toEqual([
      "This would remove your (admin) write access to owner/main.",
    ]);
  });

  it.each([
    [
      "set",
      () =>
        workflow.addOrUpdateCollaborator({
          identity,
          ledgerId,
          collaborator: "newbie",
          permission: "read",
          input: { dryRun: true },
        }),
    ],
    [
      "remove",
      () =>
        workflow.deleteCollaborator({
          identity,
          ledgerId,
          collaborator: "reader",
          input: { dryRun: true },
        }),
    ],
    [
      "leave",
      () =>
        workflow.leaveLedger({ identity, ledgerId, input: { dryRun: true } }),
    ],
  ] as const)(
    "authorizes before reading anything on a %s preview, like the commit",
    async (_op, invoke) => {
      authorizeOrThrow.mockRejectedValueOnce(new Error("denied"));
      await expect(invoke()).rejects.toThrow("denied");
      expect(getPublicApiClient).not.toHaveBeenCalled();
      expect(getApiContext).not.toHaveBeenCalled();
      expect(listLedgerCollaborators).not.toHaveBeenCalled();
      expect(getLedgerCollaboratorPermission).not.toHaveBeenCalled();
      expect(addOrUpdateLedgerCollaborator).not.toHaveBeenCalled();
      expect(deleteLedgerCollaborator).not.toHaveBeenCalled();
    },
  );
});

// A member's pinned API keys and OAuth grants end when they leave or are
// removed, so access ends with membership rather than at the next rename, and
// adding them back restores none of it.
describe("LedgerCollaboratorsWorkflow pinned-credential revocation", () => {
  const REPO_ID = 42;
  const deleteLedgerCollaborator = jest.fn();
  const getLedger = jest.fn();
  const getUserByUsername = jest.fn();
  const revokeUserPinnedKeys = jest.fn();
  const revokeUserPinnedGrants = jest.fn();
  const revokeEveryonesKeys = jest.fn();
  const revokeEveryonesGrants = jest.fn();
  let workflow: LedgerCollaboratorsWorkflow;

  beforeEach(() => {
    jest.clearAllMocks();
    deleteLedgerCollaborator.mockResolvedValue({ data: { success: true } });
    getLedger.mockResolvedValue({
      data: { success: true, data: { id: REPO_ID, private: true } },
    });
    getUserByUsername.mockImplementation(async (_db: unknown, login: string) =>
      login.toLowerCase() === "reader" ? { id: "usr_reader" } : null,
    );
    revokeUserPinnedKeys.mockResolvedValue(undefined);
    revokeUserPinnedGrants.mockResolvedValue(undefined);
    const favaApiClient = {
      collaborators: {
        deleteLedgerCollaborator,
        getLedgerCollaboratorPermission: jest.fn().mockResolvedValue({
          data: { success: true, data: { permission: "read" } },
        }),
      },
      ledgers: { getLedger },
    };
    workflow = new LedgerCollaboratorsWorkflow(
      {
        getPublicApiClient: async () => favaApiClient,
        getApiContext: async () => ({
          favaApiClient,
          favaUser: { username: "reader" },
        }),
        getAdminClient: () => favaApiClient,
      } as never,
      {} as never,
      { authorizeOrThrow: jest.fn().mockResolvedValue({}) } as never,
      {
        user: { getUserByUsername },
        apiKey: {
          revokeUserPinnedToLedger: revokeUserPinnedKeys,
          revokePinnedToLedger: revokeEveryonesKeys,
        },
        oauthGrant: {
          revokeUserPinnedToLedger: revokeUserPinnedGrants,
          revokePinnedToLedger: revokeEveryonesGrants,
        },
      } as never,
      {} as never,
      jest.fn(),
    );
  });

  const remove = (collaborator = "Reader") =>
    workflow.deleteCollaborator({ identity, ledgerId, collaborator });
  const leave = () =>
    workflow.leaveLedger({
      identity: { ...identity, userId: "usr_reader" },
      ledgerId,
    });

  it.each([
    ["removed by an admin", () => remove()],
    ["leaving", leave],
  ] as const)(
    "revokes only that member's credentials pinned to the ledger when %s",
    async (_how, end) => {
      await expect(end()).resolves.toMatchObject({ success: true });

      expect(deleteLedgerCollaborator).toHaveBeenCalledTimes(1);
      expect(getLedger).toHaveBeenCalledWith("owner", "main");
      expect(revokeUserPinnedGrants).toHaveBeenCalledWith(
        {},
        "usr_reader",
        REPO_ID,
        ledgerId,
      );
      expect(revokeUserPinnedKeys).toHaveBeenCalledWith(
        {},
        "usr_reader",
        REPO_ID,
        ledgerId,
        expect.any(Date),
      );
      // Nobody else's: not the acting admin's, not the ledger's other members'.
      expect(revokeEveryonesGrants).not.toHaveBeenCalled();
      expect(revokeEveryonesKeys).not.toHaveBeenCalled();
    },
  );

  it.each([
    [
      "remove",
      () =>
        workflow.deleteCollaborator({
          identity,
          ledgerId,
          collaborator: "reader",
          input: { dryRun: true },
        }),
    ],
    [
      "leave",
      () =>
        workflow.leaveLedger({ identity, ledgerId, input: { dryRun: true } }),
    ],
  ] as const)("revokes nothing on a %s preview", async (_op, preview) => {
    await expect(preview()).resolves.toMatchObject({ dryRun: true });
    expect(revokeUserPinnedGrants).not.toHaveBeenCalled();
    expect(revokeUserPinnedKeys).not.toHaveBeenCalled();
  });

  it("revokes nothing when the removal fails", async () => {
    deleteLedgerCollaborator.mockResolvedValueOnce({
      data: { success: false },
    });
    await expect(remove()).rejects.toMatchObject({
      category: "INTERNAL_SERVER_ERROR",
    });
    expect(revokeUserPinnedGrants).not.toHaveBeenCalled();
    expect(revokeUserPinnedKeys).not.toHaveBeenCalled();
  });

  it("revokes nothing for a login no account here holds", async () => {
    await expect(remove("stranger")).resolves.toMatchObject({ success: true });
    expect(getLedger).not.toHaveBeenCalled();
    expect(revokeUserPinnedGrants).not.toHaveBeenCalled();
    expect(revokeUserPinnedKeys).not.toHaveBeenCalled();
  });

  it.each([
    [
      "the ledger cannot be read",
      () => getLedger.mockRejectedValueOnce(new FavaApiError("down", 503)),
    ],
    [
      "a revocation fails",
      () => revokeUserPinnedGrants.mockRejectedValueOnce(new Error("db down")),
    ],
  ])("still reports the removal done when %s", async (_what, fail) => {
    fail();
    await expect(remove()).resolves.toMatchObject({ success: true });
    await expect(leave()).resolves.toMatchObject({ success: true });
  });

  it("still revokes the keys when revoking the grants fails", async () => {
    revokeUserPinnedGrants.mockRejectedValueOnce(new Error("db down"));
    await remove();
    expect(revokeUserPinnedKeys).toHaveBeenCalledTimes(1);
  });
});
