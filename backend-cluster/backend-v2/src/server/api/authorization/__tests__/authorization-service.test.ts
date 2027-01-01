import { systemIdentity, type Identity } from "@/server/api/identity";
import { setAuditSink, type AuditEvent } from "@/server/api/audit";
import { ErrorCategory, UnauthenticatedError } from "@/shared/errors";
import { BANK_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import { asyncContext, runWithOperationId } from "@/shared/async-context";
import {
  apiKeyResource,
  anonymousPrincipal,
  assertCredentialCanAttempt,
  AUTHORIZATION_ACTIONS,
  BANK_CONNECTION_RELATIONSHIPS,
  bankConnectionResource,
  authorizationActionAcceptsDelegatedCredential,
  AuthorizationDeniedError,
  AuthorizationService,
  TEMP_ASSET_NOT_FOUND_HINT,
  ledgerResource,
  LEDGER_RELATIONSHIPS,
  TEMP_ASSET_RELATIONSHIPS,
  tempAssetResource,
  type AuthorizationAction,
  type AuthorizationPrincipal,
  type AuthorizationResource,
  type AuthorizationTarget,
  type IRelationshipEvaluator,
  type RelationshipCheck,
  plaidBackgroundPrincipal,
  userResource,
  USER_RELATIONSHIPS,
} from "..";

function identity(
  method: Identity["method"] = "oauth",
  userId = "usr_alice",
  scopes: string[] = [],
): Identity {
  return {
    userId,
    method,
    scopes: new Set(scopes),
  };
}

const selfService = () =>
  new AuthorizationService({
    check: async ({ user, object }) => user === object,
  });

// Derived from the registry, so a billing action added later is covered by
// every billing case below without anyone remembering to list it here.
const BILLING_ACTIONS: readonly AuthorizationAction[] = Object.values(
  AUTHORIZATION_ACTIONS,
).filter((action) => action.startsWith("user.billing."));

const SESSION_SOCIAL_ACTIONS = [
  AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_CREATE,
  AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_DELETE,
] as const;

const LEDGER_SOCIAL_ACTIONS = [
  AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ,
  AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
  AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE,
] as const;

const LEDGER_ADMIN_ACTIONS = [
  [
    AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
    LEDGER_RELATIONSHIPS.WRITE_ADMINISTRATION,
  ],
  [
    AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
    LEDGER_RELATIONSHIPS.WRITE_ADMINISTRATION,
  ],
  [
    AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LIST,
    LEDGER_RELATIONSHIPS.READ_COLLABORATORS,
  ],
  [
    AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_PERMISSION_READ,
    LEDGER_RELATIONSHIPS.READ_COLLABORATORS,
  ],
  [
    AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_UPDATE,
    LEDGER_RELATIONSHIPS.WRITE_COLLABORATORS,
  ],
  [
    AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_DELETE,
    LEDGER_RELATIONSHIPS.WRITE_COLLABORATORS,
  ],
  [
    AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LEAVE,
    LEDGER_RELATIONSHIPS.LEAVE,
  ],
] as const;

const LEDGER_CONTENT_READ_ACTIONS = [
  AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
  AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
  AUTHORIZATION_ACTIONS.LEDGER_JOURNAL_READ,
  AUTHORIZATION_ACTIONS.LEDGER_ACCOUNTS_READ,
  AUTHORIZATION_ACTIONS.LEDGER_FILES_READ,
  AUTHORIZATION_ACTIONS.LEDGER_REPOSITORY_READ,
  AUTHORIZATION_ACTIONS.LEDGER_SHELL_READ,
  AUTHORIZATION_ACTIONS.LEDGER_ARCHIVE_READ,
  AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_READ,
] as const;

const LEDGER_CONTENT_WRITE_ACTIONS = [
  AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
  AUTHORIZATION_ACTIONS.LEDGER_ENTRIES_WRITE,
  AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_CREATE,
  AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_APPROVE,
  AUTHORIZATION_ACTIONS.LEDGER_PULL_REQUEST_REJECT,
] as const;

/** Bank actions that, naming no connection, act on the whole ledger. */
const LEDGER_WIDE_BANK_ACTIONS = [
  AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_READ,
  AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_READ,
  AUTHORIZATION_ACTIONS.BANK_TRANSACTION_CATEGORIES_SUGGEST,
  AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT,
  AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_DELETE,
] as const;

const USER_CONTROL_PLANE_ACTIONS = [
  [AUTHORIZATION_ACTIONS.LEDGER_CREATE, USER_RELATIONSHIPS.WRITE_LEDGERS],
  [
    AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_LIST,
    USER_RELATIONSHIPS.READ_PUBLIC_KEYS,
  ],
  [
    AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_READ,
    USER_RELATIONSHIPS.READ_PUBLIC_KEYS,
  ],
  [
    AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
    USER_RELATIONSHIPS.WRITE_PUBLIC_KEYS,
  ],
  [
    AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_DELETE,
    USER_RELATIONSHIPS.WRITE_PUBLIC_KEYS,
  ],
] as const;

/** Managing the account's SSH keys and API keys, each with a target it takes. */
const ACCOUNT_CREDENTIAL_ACTIONS = [
  [AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_LIST, userResource("usr_alice")],
  [AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_READ, userResource("usr_alice")],
  [AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE, userResource("usr_alice")],
  [AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_DELETE, userResource("usr_alice")],
  [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_LIST, userResource("usr_alice")],
  [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE, apiKeyResource("akey_ci")],
] as const;

/** The relationships that put the account's SSH keys or API keys in reach. */
const ACCOUNT_CREDENTIAL_RELATIONS: ReadonlySet<string> = new Set([
  USER_RELATIONSHIPS.READ_CREDENTIALS,
  USER_RELATIONSHIPS.WRITE_CREDENTIALS,
  USER_RELATIONSHIPS.READ_PUBLIC_KEYS,
  USER_RELATIONSHIPS.WRITE_PUBLIC_KEYS,
]);

/**
 * Actions on those relationships that a ledger-pinned credential may still
 * take, because neither reaches past the pin.
 */
const PIN_PRESERVING_CREDENTIAL_ACTIONS: Readonly<
  Partial<Record<AuthorizationAction, string>>
> = {
  [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE]:
    "a key minted under a pin inherits that pin, and an API key cannot mint",
  [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_INTROSPECT]:
    "reports only on a token whose plaintext the caller already holds",
};

const ASSISTED_ACTION_CASES = [
  {
    action: AUTHORIZATION_ACTIONS.ASSISTED_FILE_PARSE,
    scope: "ledger.read",
    resource: [
      userResource("usr_alice"),
      tempAssetResource("tmp/usr_alice/file.csv"),
    ],
    checks: [
      ["user", USER_RELATIONSHIPS.OWNER],
      ["temp_asset", TEMP_ASSET_RELATIONSHIPS.OWNER],
    ],
  },
  {
    action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
    scope: "ledger.read",
    resource: [
      tempAssetResource("tmp/usr_alice/receipt.pdf"),
      ledgerResource("alice/main"),
    ],
    checks: [
      ["temp_asset", TEMP_ASSET_RELATIONSHIPS.OWNER],
      ["ledger", LEDGER_RELATIONSHIPS.READ_CONTENTS],
      ["ledger", LEDGER_RELATIONSHIPS.READ_ASSETS],
    ],
  },
  {
    action: AUTHORIZATION_ACTIONS.ASSISTED_CATEGORIES_SUGGEST,
    scope: "ledger.read",
    resource: ledgerResource("alice/main"),
    checks: [
      ["ledger", LEDGER_RELATIONSHIPS.READ_CONTENTS],
      ["ledger", LEDGER_RELATIONSHIPS.WRITE_AI],
    ],
  },
  {
    action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_INSERT,
    scope: "ledger.write",
    resource: [
      tempAssetResource("tmp/usr_alice/receipt.pdf"),
      ledgerResource("alice/main"),
    ],
    checks: [
      ["temp_asset", TEMP_ASSET_RELATIONSHIPS.OWNER],
      ["ledger", LEDGER_RELATIONSHIPS.WRITE_CONTENTS],
      ["ledger", LEDGER_RELATIONSHIPS.WRITE_ASSETS],
    ],
  },
  {
    action: AUTHORIZATION_ACTIONS.TEMP_ASSET_UPLOAD_CREATE,
    scope: "ledger.read",
    resource: userResource("usr_alice"),
    checks: [["user", USER_RELATIONSHIPS.OWNER]],
  },
  {
    action: AUTHORIZATION_ACTIONS.TEMP_ASSET_DOWNLOAD_READ,
    scope: "ledger.read",
    resource: tempAssetResource("tmp/usr_alice/receipt.pdf"),
    checks: [["temp_asset", TEMP_ASSET_RELATIONSHIPS.OWNER]],
  },
  {
    action: AUTHORIZATION_ACTIONS.AI_MODEL_INVOKE,
    scope: "ledger.write",
    resource: userResource("usr_alice"),
    checks: [["user", USER_RELATIONSHIPS.OWNER]],
  },
  {
    action: AUTHORIZATION_ACTIONS.AI_LEDGER_ASK,
    scope: "ledger.read",
    resource: ledgerResource("alice/main"),
    checks: [["ledger", LEDGER_RELATIONSHIPS.READ_CONTENTS]],
  },
  {
    action: AUTHORIZATION_ACTIONS.AI_LEDGER_AGENT,
    scope: "ledger.write",
    resource: ledgerResource("alice/main"),
    checks: [
      ["ledger", LEDGER_RELATIONSHIPS.WRITE_CONTENTS],
      ["ledger", LEDGER_RELATIONSHIPS.WRITE_AI],
    ],
  },
] as const;

describe("AuthorizationService", () => {
  afterEach(() => setAuditSink(undefined));

  it.each(LEDGER_CONTENT_READ_ACTIONS)(
    "requires current content readability for %s",
    async (action) => {
      const relationships = { check: jest.fn(async () => true) };
      const principal = identity("oauth", "usr_alice", ["ledger.read"]);
      const resource = ledgerResource("alice/main");
      await expect(
        new AuthorizationService(relationships).authorize({
          principal,
          action,
          resource,
        }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
      expect(relationships.check).toHaveBeenCalledWith({
        user: userResource(principal.userId),
        relation: LEDGER_RELATIONSHIPS.READ_CONTENTS,
        object: resource,
      });
    },
  );

  it.each(LEDGER_CONTENT_WRITE_ACTIONS)(
    "requires current content writability for %s",
    async (action) => {
      const relationships = { check: jest.fn(async () => true) };
      const principal = identity("apikey", "usr_alice", ["ledger.write"]);
      const resource = ledgerResource("alice/main");
      await expect(
        new AuthorizationService(relationships).authorize({
          principal,
          action,
          resource,
        }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
      expect(relationships.check).toHaveBeenCalledWith({
        user: userResource(principal.userId),
        relation: LEDGER_RELATIONSHIPS.WRITE_CONTENTS,
        object: resource,
      });
    },
  );

  it("allows anonymous public-read evaluation but denies anonymous writes before source work", async () => {
    const relationships = { check: jest.fn(async (_input: unknown) => true) };
    const service = new AuthorizationService(relationships);
    const principal = anonymousPrincipal();
    const resource = ledgerResource("alice/public");
    await expect(
      service.authorize({
        principal,
        action: AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
        resource,
      }),
    ).resolves.toMatchObject({ allowed: true });
    expect(relationships.check).toHaveBeenLastCalledWith({
      user: userResource("anonymous"),
      relation: LEDGER_RELATIONSHIPS.READ_CONTENTS,
      object: resource,
    });

    relationships.check.mockClear();
    await expect(
      service.authorize({
        principal,
        action: AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
        resource,
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  it("preserves a 401 when an anonymous caller cannot read the ledger", async () => {
    const service = new AuthorizationService({ check: async () => false });
    await expect(
      service.authorizeOrThrow({
        principal: anonymousPrincipal(),
        action: AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
        resource: ledgerResource("alice/private"),
      }),
    ).rejects.toBeInstanceOf(UnauthenticatedError);
  });

  describe("deleting the account", () => {
    // What the Beancount app's sign-in always holds: every scope, account-wide.
    const appToken = (overrides: Partial<Identity> = {}): Identity => ({
      ...identity("oauth", "usr_alice", [
        "openid",
        "offline_access",
        "ledger.read",
        "ledger.write",
        "ledger.admin",
      ]),
      oauthClientId: "beancount-mobile",
      ...overrides,
    });

    it.each([
      ["a browser session", identity("session")],
      ["the Beancount app's sign-in", appToken()],
    ])("allows %s to delete its own account", async (_label, principal) => {
      await expect(
        selfService().authorize({
          principal,
          action: AUTHORIZATION_ACTIONS.USER_DELETE,
          resource: userResource("usr_alice"),
        }),
      ).resolves.toEqual({
        allowed: true,
        action: AUTHORIZATION_ACTIONS.USER_DELETE,
        resource: "user:usr_alice",
      });
    });

    it.each([
      ["an openid-only token", appToken({ scopes: new Set(["openid"]) })],
      [
        "a token without ledger.admin",
        appToken({
          scopes: new Set(["openid", "ledger.read", "ledger.write"]),
        }),
      ],
      [
        "a token pinned to one ledger",
        appToken({ ledgerScope: "alice/books", ledgerScopeRepoId: 7 }),
      ],
      ["an API key", identity("apikey", "usr_alice", ["ledger.admin"])],
    ])("refuses %s before any relationship read", async (_label, principal) => {
      const relationships = { check: jest.fn(async () => true) };
      await expect(
        new AuthorizationService(relationships).authorize({
          principal,
          action: AUTHORIZATION_ACTIONS.USER_DELETE,
          resource: userResource("usr_alice"),
        }),
      ).resolves.toMatchObject({
        allowed: false,
        reason: "credential_not_permitted",
      });
      expect(relationships.check).not.toHaveBeenCalled();
    });

    it("refuses a pinned token as FORBIDDEN naming the pin", async () => {
      await expect(
        selfService().authorizeOrThrow({
          principal: appToken({ ledgerScope: "alice/books" }),
          action: AUTHORIZATION_ACTIONS.USER_DELETE,
          resource: userResource("usr_alice"),
        }),
      ).rejects.toMatchObject({
        category: ErrorCategory.FORBIDDEN,
        metadata: {
          reason: "credential_not_permitted",
          hint: expect.stringContaining("ledger pin"),
        },
      });
    });
  });

  it.each(ASSISTED_ACTION_CASES)(
    "declares the complete relationship composition for $action",
    async ({ action, scope, resource, checks }) => {
      const relationships: IRelationshipEvaluator = {
        check: jest.fn(async () => true),
      };
      const principal = {
        ...identity("oauth", "usr_alice", [scope]),
        ...(checks.some(([type]) => type === "ledger") && {
          ledgerScope: "alice/main",
        }),
      };
      const service = new AuthorizationService(relationships);

      await expect(
        service.authorizeOrThrow({ principal, action, resource }),
      ).resolves.toMatchObject({ allowed: true, action });
      expect(relationships.check).toHaveBeenCalledTimes(checks.length);
      expect(
        (relationships.check as jest.Mock).mock.calls.map(([check]) => [
          check.object.split(":", 1)[0],
          check.relation,
        ]),
      ).toEqual(checks);
    },
  );

  it.each(
    ASSISTED_ACTION_CASES.flatMap((testCase) =>
      testCase.checks.map((deniedCheck) => ({ testCase, deniedCheck })),
    ),
  )(
    "denies $testCase.action when $deniedCheck is missing",
    async ({ testCase, deniedCheck }) => {
      const service = new AuthorizationService({
        check: async ({ relation, object }) =>
          !(
            object.startsWith(`${deniedCheck[0]}:`) &&
            relation === deniedCheck[1]
          ),
      });
      const principal = {
        ...identity("oauth", "usr_alice", [testCase.scope]),
        ledgerScope: "alice/main",
      };
      await expect(
        service.authorize({
          principal,
          action: testCase.action,
          resource: testCase.resource,
        }),
      ).resolves.toMatchObject({
        allowed: false,
        reason: "relationship_denied",
        failedResourceType: deniedCheck[0],
      });
    },
  );

  it("denies a ledger-pinned credential before any relationship source read", async () => {
    const relationships: IRelationshipEvaluator = {
      check: jest.fn(async () => true),
    };
    const service = new AuthorizationService(relationships);
    await expect(
      service.authorize({
        principal: {
          ...identity("oauth", "usr_alice", ["ledger.write"]),
          ledgerScope: "alice/other",
        },
        action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
        resource: [
          tempAssetResource("tmp/usr_alice/receipt.pdf"),
          ledgerResource("alice/main"),
        ],
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
      failedResourceType: "ledger",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  it("does not grant account lifecycle authority to API keys", async () => {
    const service = selfService();

    await expect(
      service.authorize({
        principal: identity("apikey"),
        action: AUTHORIZATION_ACTIONS.USER_DELETE,
        resource: userResource("usr_alice"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
  });

  it("allows delegated feed reads only for the exact-self user", async () => {
    const principal = identity("oauth", "usr_alice", ["ledger.read"]);
    const action = AUTHORIZATION_ACTIONS.USER_SOCIAL_FEED_READ;
    expect(authorizationActionAcceptsDelegatedCredential(action)).toBe(true);
    await expect(
      selfService().authorize({
        principal,
        action,
        resource: userResource("usr_alice"),
      }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      selfService().authorize({
        principal,
        action,
        resource: userResource("usr_bob"),
      }),
    ).resolves.toMatchObject({ allowed: false, reason: "relationship_denied" });
    await expect(
      selfService().authorize({
        principal: anonymousPrincipal(),
        action,
        resource: userResource("usr_alice"),
      }),
    ).resolves.toMatchObject({ allowed: false });
  });

  it.each(SESSION_SOCIAL_ACTIONS)(
    "does not classify session-only social action %s as delegated parity work",
    (action) => {
      expect(authorizationActionAcceptsDelegatedCredential(action)).toBe(false);
    },
  );

  it.each(SESSION_SOCIAL_ACTIONS)(
    "allows a session to perform %s on its own social resource",
    async (action) => {
      const principal = identity("session");
      await expect(
        selfService().authorize({
          principal,
          action,
          resource: userResource(principal.userId),
        }),
      ).resolves.toMatchObject({ allowed: true, action });
    },
  );

  it.each(SESSION_SOCIAL_ACTIONS)(
    "denies delegated credentials for session-only social action %s before source work",
    async (action) => {
      const relationships = { check: jest.fn(async () => true) };
      const service = new AuthorizationService(relationships);
      for (const principal of [
        identity("oauth", "usr_alice", ["ledger.admin"]),
        identity("apikey", "usr_alice", ["ledger.admin"]),
      ]) {
        await expect(
          service.authorize({
            principal,
            action,
            resource: userResource(principal.userId),
          }),
        ).resolves.toMatchObject({
          allowed: false,
          reason: "credential_not_permitted",
        });
      }
      expect(relationships.check).not.toHaveBeenCalled();
    },
  );

  it.each([
    [AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ, "ledger.read"],
    [AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE, "ledger.write"],
    [AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE, "ledger.write"],
  ] as const)(
    "allows %s only with its preserved capability and current ledger relationship",
    async (action, scope) => {
      const relationships = { check: jest.fn(async () => true) };
      const service = new AuthorizationService(relationships);
      const principal = identity("apikey", "usr_alice", [scope]);
      const resource = ledgerResource("alice/main");
      await expect(
        service.authorize({ principal, action, resource }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
      expect(relationships.check).toHaveBeenCalledWith({
        user: userResource("usr_alice"),
        relation: "can_read_contents",
        object: resource,
      });
    },
  );

  it.each(LEDGER_SOCIAL_ACTIONS)(
    "denies %s when the current Gitea relationship is unreadable",
    async (action) => {
      const service = new AuthorizationService({ check: async () => false });
      const principal = identity("session");
      await expect(
        service.authorize({
          principal,
          action,
          resource: ledgerResource("alice/private"),
        }),
      ).resolves.toMatchObject({
        allowed: false,
        reason: "relationship_denied",
      });
    },
  );

  it.each(LEDGER_ADMIN_ACTIONS)(
    "requires the explicit %s control-plane relationship",
    async (action, relation) => {
      const relationships = { check: jest.fn(async () => true) };
      const principal = identity("apikey", "usr_alice", ["ledger.admin"]);
      const resource = ledgerResource("alice/main");
      await expect(
        new AuthorizationService(relationships).authorize({
          principal,
          action,
          resource,
        }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
      expect(relationships.check).toHaveBeenCalledWith({
        user: userResource(principal.userId),
        relation,
        object: resource,
      });
    },
  );

  it.each(USER_CONTROL_PLANE_ACTIONS)(
    "requires the explicit %s exact-self relationship",
    async (action, relation) => {
      const relationships = { check: jest.fn(async () => true) };
      const principal = identity("oauth", "usr_alice", ["ledger.admin"]);
      const resource = userResource(principal.userId);
      await expect(
        new AuthorizationService(relationships).authorize({
          principal,
          action,
          resource,
        }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
      expect(relationships.check).toHaveBeenCalledWith({
        user: resource,
        relation,
        object: resource,
      });
    },
  );

  it.each([
    ...LEDGER_ADMIN_ACTIONS.map(([action]) => action),
    ...USER_CONTROL_PLANE_ACTIONS.map(([action]) => action),
  ])("preserves the ledger.admin credential ceiling for %s", async (action) => {
    const relationships = { check: jest.fn(async () => true) };
    const principal = identity("oauth", "usr_alice", ["ledger.write"]);
    const resource =
      action.startsWith("user.") || action === "ledger.create"
        ? userResource(principal.userId)
        : ledgerResource("alice/main");
    await expect(
      new AuthorizationService(relationships).authorize({
        principal,
        action,
        resource,
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  describe("managing the account's SSH keys and API keys", () => {
    const pinned = (method: "apikey" | "oauth"): Identity => ({
      ...identity(method, "usr_alice", ["ledger.admin"]),
      ledgerScope: "alice/books",
      ledgerScopeRepoId: 7,
    });

    it.each(
      ACCOUNT_CREDENTIAL_ACTIONS.flatMap(([action, resource]) =>
        (["apikey", "oauth"] as const).map(
          (method) => [action, method, resource] as const,
        ),
      ),
    )(
      "%s refuses a credential pinned to one ledger (%s) before any relationship read",
      async (action, method, resource) => {
        const relationships = { check: jest.fn(async () => true) };
        const service = new AuthorizationService(relationships, jest.fn());
        await expect(
          service.authorize({ principal: pinned(method), action, resource }),
        ).resolves.toMatchObject({
          allowed: false,
          reason: "credential_not_permitted",
        });
        expect(relationships.check).not.toHaveBeenCalled();
      },
    );

    it.each(
      ACCOUNT_CREDENTIAL_ACTIONS.flatMap(([action, resource]) =>
        (["session", "apikey", "oauth"] as const).map(
          (method) => [action, method, resource] as const,
        ),
      ),
    )(
      "%s admits an account-wide credential (%s)",
      async (action, method, resource) => {
        const service = new AuthorizationService(
          { check: async () => true },
          jest.fn(),
        );
        await expect(
          service.authorize({
            principal: identity(method, "usr_alice", ["ledger.admin"]),
            action,
            resource,
          }),
        ).resolves.toMatchObject({ allowed: true });
      },
    );

    it("refuses a pinned credential as FORBIDDEN naming the pin, not a concealed not-found", async () => {
      const service = new AuthorizationService(
        { check: async () => true },
        jest.fn(),
      );
      await expect(
        service.authorizeOrThrow({
          principal: pinned("apikey"),
          action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
          resource: apiKeyResource("akey_ci"),
        }),
      ).rejects.toMatchObject({
        category: ErrorCategory.FORBIDDEN,
        metadata: {
          reason: "credential_not_permitted",
          hint: expect.stringContaining("ledger pin"),
        },
      });
    });

    // Derived from the catalog's behaviour, so an action added later on these
    // relationships is held to the same rule without anyone listing it here.
    it("lets no ledger-pinned credential act on the account's SSH keys or API keys", async () => {
      const targeting = new Set<AuthorizationAction>();
      for (const action of Object.values(AUTHORIZATION_ACTIONS)) {
        for (const resource of [
          userResource("usr_alice"),
          apiKeyResource("akey_ci"),
        ]) {
          const relations: string[] = [];
          await new AuthorizationService(
            {
              check: async ({ relation }) => {
                relations.push(relation);
                return true;
              },
            },
            jest.fn(),
          ).authorize({ principal: identity("session"), action, resource });
          if (relations.some((each) => ACCOUNT_CREDENTIAL_RELATIONS.has(each)))
            targeting.add(action);
        }
      }
      expect([...targeting]).toEqual(
        expect.arrayContaining([
          ...ACCOUNT_CREDENTIAL_ACTIONS.map(([action]) => action),
          ...Object.keys(PIN_PRESERVING_CREDENTIAL_ACTIONS),
        ]),
      );

      const admittedUnderPin = new Set<AuthorizationAction>();
      const service = new AuthorizationService(
        { check: async () => true },
        jest.fn(),
      );
      for (const action of targeting) {
        for (const method of ["apikey", "oauth"] as const) {
          for (const resource of [
            userResource("usr_alice"),
            apiKeyResource("akey_ci"),
          ]) {
            const decision = await service.authorize({
              principal: pinned(method),
              action,
              resource,
            });
            if (decision.allowed) admittedUnderPin.add(action);
          }
        }
      }
      expect([...admittedUnderPin].sort()).toEqual(
        Object.keys(PIN_PRESERVING_CREDENTIAL_ACTIONS).sort(),
      );
    });
  });

  it("conceals ledger administration and collaborator relationship denials", async () => {
    const principal = identity("oauth", "usr_alice", ["ledger.admin"]);
    for (const [action] of LEDGER_ADMIN_ACTIONS) {
      await expect(
        new AuthorizationService({ check: async () => false }).authorizeOrThrow(
          {
            principal,
            action,
            resource: ledgerResource("alice/private"),
          },
        ),
      ).rejects.toMatchObject({
        category: ErrorCategory.NOT_FOUND,
        message: "Ledger not found",
      });
    }
  });

  // w23-routine/069: "Ledger not found" told a reader that a ledger it had just read
  // was gone. Leave keeps its own refusal (w23-routine/063).
  it.each(
    LEDGER_ADMIN_ACTIONS.filter(
      ([action]) => action !== AUTHORIZATION_ACTIONS.LEDGER_COLLABORATORS_LEAVE,
    ),
  )(
    "refuses %s to a caller who can read the ledger, naming admin access",
    async (action, relation) => {
      const relationships = {
        check: jest.fn(
          async ({ relation: asked }: { relation: string }) =>
            asked === LEDGER_RELATIONSHIPS.READ_CONTENTS,
        ),
      };
      const service = new AuthorizationService(relationships);
      const input = {
        principal: identity("oauth", "usr_alice", ["ledger.admin"]),
        action,
        resource: ledgerResource("open_ledger/3m"),
      };
      await expect(service.authorize(input)).resolves.toMatchObject({
        allowed: false,
        reason: "insufficient_relationship",
      });
      await expect(service.authorizeOrThrow(input)).rejects.toMatchObject({
        category: ErrorCategory.FORBIDDEN,
        message: expect.stringMatching(
          /^\w.* open_ledger\/3m requires admin access to it$/,
        ),
      });
      expect(relationships.check).toHaveBeenCalledWith(
        expect.objectContaining({ relation }),
      );
    },
  );

  // w1/194: a write to a ledger the caller cannot see answered FORBIDDEN while
  // its reads answered NOT_FOUND, so a mistyped name read as missing authority.
  describe("a write to a ledger the caller cannot see", () => {
    const writer = identity("oauth", "usr_alice", ["ledger.write"]);
    const admin = identity("oauth", "usr_alice", ["ledger.admin"]);
    const cases = [
      ...LEDGER_CONTENT_WRITE_ACTIONS.map((action) => ({
        action,
        principal: writer,
        resource: ledgerResource("alice/missing") as AuthorizationResource,
        needs: "write",
      })),
      ...[
        AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
        AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE,
        AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ,
      ].map((action) => ({
        action,
        principal: writer,
        resource: ledgerResource("alice/missing") as AuthorizationResource,
        needs: undefined,
      })),
      {
        action: AUTHORIZATION_ACTIONS.BANK_CONNECTIONS_LIST,
        principal: admin,
        resource: bankConnectionResource(
          "alice/missing",
        ) as AuthorizationResource,
        needs: "admin",
      },
      // w1/223, w31-routine/419: the ledger-wide bank actions named a bank
      // connection the caller never named, as if none were linked.
      ...LEDGER_WIDE_BANK_ACTIONS.map((action) => ({
        action,
        principal: admin,
        resource: bankConnectionResource(
          "alice/missing",
        ) as AuthorizationResource,
        needs: "admin",
      })),
    ];

    it.each(cases)(
      "conceals $action as Ledger not found",
      async ({ action, principal, resource }) => {
        await expect(
          new AuthorizationService({
            check: async () => false,
          }).authorizeOrThrow({ principal, action, resource }),
        ).rejects.toMatchObject({
          category: ErrorCategory.NOT_FOUND,
          message: "Ledger not found",
        });
      },
    );

    it.each(cases.filter(({ needs }) => needs !== undefined))(
      "tells a reader that $action needs $needs access",
      async ({ action, principal, resource, needs }) => {
        const service = new AuthorizationService({
          check: async ({ relation }) =>
            relation === LEDGER_RELATIONSHIPS.READ_CONTENTS,
        });
        await expect(
          service.authorizeOrThrow({ principal, action, resource }),
        ).rejects.toMatchObject({
          category: ErrorCategory.FORBIDDEN,
          message: expect.stringMatching(
            new RegExp(`^\\w.* alice/missing requires ${needs} access to it$`),
          ),
        });
      },
    );

    it.each(LEDGER_WIDE_BANK_ACTIONS)(
      "keeps the connection's concealment when %s names one",
      async (action) => {
        await expect(
          new AuthorizationService({
            check: async () => false,
          }).authorizeOrThrow({
            principal: admin,
            action,
            resource: bankConnectionResource("alice/missing", "pitm_1"),
          }),
        ).rejects.toMatchObject({
          category: ErrorCategory.NOT_FOUND,
          message: "Bank connection not found",
          metadata: { hint: BANK_NOT_FOUND_HINT },
        });
      },
    );

    // w23-routine/024: the credential's own scope refuses before any of this.
    it.each([
      AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT,
      AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_DELETE,
    ])(
      "keeps a read-only credential's ledger-wide %s refusal FORBIDDEN naming ledger.write",
      async (action) => {
        const relationships = { check: jest.fn(async () => false) };
        await expect(
          new AuthorizationService(relationships).authorizeOrThrow({
            principal: identity("oauth", "usr_alice", ["ledger.read"]),
            action,
            resource: bankConnectionResource("alice/missing"),
          }),
        ).rejects.toMatchObject({
          category: ErrorCategory.FORBIDDEN,
          message: 'This operation requires the "ledger.write" scope',
        });
        expect(relationships.check).not.toHaveBeenCalled();
      },
    );

    it.each(LEDGER_CONTENT_WRITE_ACTIONS)(
      "keeps a read-only credential's %s refusal FORBIDDEN",
      async (action) => {
        const relationships = { check: jest.fn(async () => false) };
        await expect(
          new AuthorizationService(relationships).authorizeOrThrow({
            principal: identity("oauth", "usr_alice", ["ledger.read"]),
            action,
            resource: ledgerResource("alice/missing"),
          }),
        ).rejects.toMatchObject({ category: ErrorCategory.FORBIDDEN });
        expect(relationships.check).not.toHaveBeenCalled();
      },
    );
  });

  it("keeps concealing a denial when the reader check is unavailable", async () => {
    const service = new AuthorizationService({
      check: async ({ relation }) => {
        if (relation === LEDGER_RELATIONSHIPS.READ_CONTENTS) {
          throw new Error("source unavailable");
        }
        return false;
      },
    });
    await expect(
      service.authorizeOrThrow({
        principal: identity("oauth", "usr_alice", ["ledger.admin"]),
        action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
        resource: ledgerResource("alice/private"),
      }),
    ).rejects.toMatchObject({
      category: ErrorCategory.NOT_FOUND,
      message: "Ledger not found",
    });
  });

  it.each(LEDGER_CONTENT_READ_ACTIONS)(
    "conceals relationship denials but preserves credential denials for %s",
    async (action) => {
      const relationships = { check: jest.fn(async () => false) };
      const service = new AuthorizationService(relationships);
      const principal = identity("oauth", "usr_alice", ["ledger.read"]);
      const resource = ledgerResource("alice/private");
      await expect(
        service.authorizeOrThrow({ principal, action, resource }),
      ).rejects.toMatchObject({
        category: ErrorCategory.NOT_FOUND,
        message: "Ledger not found",
      });
      relationships.check.mockClear();
      for (const restricted of [
        { ...principal, scopes: new Set<string>() },
        { ...principal, ledgerScope: "alice/other" },
      ]) {
        await expect(
          service.authorizeOrThrow({ principal: restricted, action, resource }),
        ).rejects.toMatchObject({ category: ErrorCategory.FORBIDDEN });
      }
      expect(relationships.check).not.toHaveBeenCalled();
    },
  );

  it("checks a ledger pin before any control-plane relationship lookup", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const principal = {
      ...identity("apikey", "usr_alice", ["ledger.admin"]),
      ledgerScope: "alice/allowed",
    };
    await expect(
      new AuthorizationService(relationships).authorize({
        principal,
        action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
        resource: ledgerResource("alice/other"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  // w23-routine/232: host usernames are case-insensitive, so the pin holds the owner's
  // other spellings on REST and GraphQL as it does on MCP; the name is exact.
  it.each([
    ["alice/allowed", true],
    ["Alice/allowed", true],
    ["ALICE/allowed", true],
    ["alice/other", false],
    ["mallory/allowed", false],
  ])(
    "admits %s under a pin on alice/allowed: %s",
    async (spelling, admitted) => {
      const service = new AuthorizationService({ check: async () => true });
      const decision = await service.authorize({
        principal: {
          ...identity("oauth", "usr_alice", ["ledger.write"]),
          ledgerScope: "alice/allowed",
        },
        action: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
        resource: ledgerResource(spelling),
      });
      expect(decision).toMatchObject(
        admitted
          ? { allowed: true }
          : { allowed: false, reason: "credential_not_permitted" },
      );
    },
  );

  it("enforces a delegated credential's ledger pin before Gitea lookup", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const service = new AuthorizationService(relationships);
    const principal = {
      ...identity("oauth", "usr_alice", ["ledger.write"]),
      ledgerScope: "alice/allowed",
    };
    await expect(
      service.authorize({
        principal,
        action: AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
        resource: ledgerResource("alice/other"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  it.each([
    [
      AUTHORIZATION_ACTIONS.LEDGER_CATALOG_READ,
      userResource("usr_alice"),
      USER_RELATIONSHIPS.READ_LEDGERS,
    ],
    [
      AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
      ledgerResource("alice/main"),
      LEDGER_RELATIONSHIPS.READ_CONTENTS,
    ],
  ] as const)(
    "authorizes a workload principal through the canonical %s contract",
    async (action, resource, relation) => {
      const relationships: IRelationshipEvaluator = {
        check: jest.fn(async () => true),
      };
      const service = new AuthorizationService(relationships);
      const principal = systemIdentity("usr_alice", "directive-counts");

      await expect(
        service.authorize({ principal, action, resource }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
      expect(relationships.check).toHaveBeenCalledWith({
        user: "user:usr_alice",
        relation,
        object: resource,
      });
    },
  );

  it("denies a ledger-pinned credential before relationship evaluation", async () => {
    const relationships: IRelationshipEvaluator = {
      check: jest.fn(async () => true),
    };
    const service = new AuthorizationService(relationships);

    await expect(
      service.authorize({
        principal: {
          ...identity("oauth", "usr_alice", ["ledger.read"]),
          ledgerScope: "alice/main",
        },
        action: AUTHORIZATION_ACTIONS.LEDGER_REPORTS_READ,
        resource: ledgerResource("alice/other"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  it("enumerates every billing action, plan changes included", () => {
    // Anti-vacuity floor: a broken prefix filter must not empty the cases.
    expect(BILLING_ACTIONS.length).toBeGreaterThanOrEqual(9);
    expect(BILLING_ACTIONS).toEqual(
      expect.arrayContaining([
        AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_PREVIEW,
        AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_APPLY,
        AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_CANCEL,
      ]),
    );
  });

  it.each(BILLING_ACTIONS)(
    "allows a browser session to perform %s for its own billing resource",
    async (action) => {
      const service = selfService();
      await expect(
        service.authorize({
          principal: identity("session"),
          action,
          resource: userResource("usr_alice"),
        }),
      ).resolves.toMatchObject({ allowed: true, action });
    },
  );

  it.each(
    BILLING_ACTIONS.flatMap((action) =>
      (["oauth", "apikey"] as const).map((method) => [action, method] as const),
    ),
  )(
    "denies %s to a %s credential before relationship evaluation",
    async (action, method) => {
      const relationships: IRelationshipEvaluator = {
        check: jest.fn(async () => true),
      };
      const service = new AuthorizationService(relationships);
      await expect(
        service.authorizeOrThrow({
          principal: identity(method, "usr_alice", [
            "ledger.read",
            "ledger.write",
            "ledger.admin",
          ]),
          action,
          resource: userResource("usr_alice"),
        }),
      ).rejects.toMatchObject({
        category: ErrorCategory.FORBIDDEN,
        message: "Managing billing requires a full signed-in session",
      });
      expect(relationships.check).not.toHaveBeenCalled();
    },
  );

  describe("the Beancount app's billing (ADR 001 D13)", () => {
    const APP_ACTIONS: readonly AuthorizationAction[] = [
      AUTHORIZATION_ACTIONS.USER_BILLING_STATUS_READ,
      AUTHORIZATION_ACTIONS.USER_BILLING_STORE_IDENTITY_READ,
      AUTHORIZATION_ACTIONS.USER_BILLING_STORE_PURCHASE_CONFIRM,
    ];
    const oauthFrom = (oauthClientId: string, userId = "usr_alice") => ({
      ...identity("oauth", userId),
      oauthClientId,
    });

    it.each(APP_ACTIONS)(
      "does not make %s a parity obligation for REST and MCP",
      (action) => {
        expect(authorizationActionAcceptsDelegatedCredential(action)).toBe(
          false,
        );
      },
    );

    it.each(APP_ACTIONS)("lets the app perform %s", async (action) => {
      await expect(
        selfService().authorize({
          principal: oauthFrom("beancount-mobile"),
          action,
          resource: userResource("usr_alice"),
        }),
      ).resolves.toMatchObject({ allowed: true, action });
    });

    it.each(APP_ACTIONS)(
      "keeps %s from every other OAuth client",
      async (action) => {
        const relationships: IRelationshipEvaluator = {
          check: jest.fn(async () => true),
        };
        await expect(
          new AuthorizationService(relationships).authorizeOrThrow({
            principal: oauthFrom("discourse-forum"),
            action,
            resource: userResource("usr_alice"),
          }),
        ).rejects.toMatchObject({
          category: ErrorCategory.FORBIDDEN,
          message: "Managing billing requires a full signed-in session",
        });
        expect(relationships.check).not.toHaveBeenCalled();
      },
    );

    it.each(APP_ACTIONS)(
      "keeps %s to the app user's own account",
      async (action) => {
        await expect(
          selfService().authorize({
            principal: oauthFrom("beancount-mobile"),
            action,
            resource: userResource("usr_bob"),
          }),
        ).resolves.toMatchObject({
          allowed: false,
          reason: "relationship_denied",
        });
      },
    );

    it.each(BILLING_ACTIONS.filter((each) => !APP_ACTIONS.includes(each)))(
      "keeps Stripe's %s session-only, even for the app",
      async (action) => {
        await expect(
          selfService().authorizeOrThrow({
            principal: oauthFrom("beancount-mobile"),
            action,
            resource: userResource("usr_alice"),
          }),
        ).rejects.toMatchObject({ category: ErrorCategory.FORBIDDEN });
      },
    );
  });

  it.each(BILLING_ACTIONS)(
    "denies cross-user billing relationship for %s",
    async (action) => {
      const service = selfService();
      await expect(
        service.authorize({
          principal: identity("session", "usr_alice"),
          action,
          resource: userResource("usr_bob"),
        }),
      ).resolves.toMatchObject({
        allowed: false,
        reason: "relationship_denied",
      });
    },
  );

  it("does not use transport operation metadata as an authorization input", async () => {
    const service = selfService();
    const input = {
      principal: identity("apikey"),
      action: AUTHORIZATION_ACTIONS.USER_DELETE,
      resource: userResource("usr_alice"),
    };

    const direct = await service.authorize(input);
    const requestBound = await asyncContext.run({ requestId: "req_1" }, () =>
      runWithOperationId("GQL Mutation.deleteAccount", () =>
        service.authorize(input),
      ),
    );

    expect(requestBound).toEqual(direct);
    expect(direct).toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
  });

  it("rejects an identity whose principal disagrees with its acting user", async () => {
    const malformed = {
      ...identity("oauth", "usr_alice", ["ledger.admin"]),
      principal: { type: "user" as const, id: "usr_mallory" },
    };
    const service = new AuthorizationService({ check: async () => true });
    await expect(
      service.authorize({
        principal: malformed,
        action: AUTHORIZATION_ACTIONS.USER_DELETE,
        resource: userResource("usr_alice"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
  });

  it("rejects an identity whose assurance disagrees with its method", async () => {
    const service = new AuthorizationService({ check: async () => true });
    await expect(
      service.authorize({
        principal: {
          ...identity("oauth", "usr_alice", ["ledger.read"]),
          assurance: { type: "interactive" },
        },
        action: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
        resource: userResource("usr_alice"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
  });

  it("denies another user's resource", async () => {
    const service = selfService();

    await expect(
      service.authorize({
        principal: identity("oauth", "usr_alice", ["ledger.admin"]),
        action: AUTHORIZATION_ACTIONS.USER_DELETE,
        resource: userResource("usr_bob"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "relationship_denied",
    });
  });

  it.each([
    [AUTHORIZATION_ACTIONS.USER_PROFILE_READ, "oauth", ["ledger.read"], "user"],
    [AUTHORIZATION_ACTIONS.USER_PROFILE_SEARCH, "session", [], "user"],
    [AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE, "session", [], "user"],
    [AUTHORIZATION_ACTIONS.USER_DELETE, "oauth", ["ledger.admin"], "user"],
    [
      AUTHORIZATION_ACTIONS.USER_CREDENTIALS_LIST,
      "oauth",
      ["ledger.admin"],
      "user",
    ],
    [
      AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE,
      "oauth",
      ["ledger.admin"],
      "user",
    ],
    [
      AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
      "apikey",
      ["ledger.admin"],
      "api_key",
    ],
  ] as const)(
    "allows %s with its preserved credential ceiling",
    async (action, method, scopes, resourceType) => {
      const relationships: IRelationshipEvaluator = {
        check: jest.fn(async () => true),
      };
      const service = new AuthorizationService(relationships);
      const resource =
        resourceType === "user"
          ? userResource("usr_alice")
          : apiKeyResource("akey_1");

      await expect(
        service.authorize({
          principal: identity(method, "usr_alice", [...scopes]),
          action,
          resource,
        }),
      ).resolves.toMatchObject({ allowed: true, action, resource });
    },
  );

  it.each([
    [AUTHORIZATION_ACTIONS.USER_PROFILE_READ, "oauth", []],
    [AUTHORIZATION_ACTIONS.USER_PROFILE_SEARCH, "oauth", ["ledger.read"]],
    [AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE, "oauth", ["ledger.write"]],
    [AUTHORIZATION_ACTIONS.USER_DELETE, "oauth", ["openid"]],
    [AUTHORIZATION_ACTIONS.USER_DELETE, "oauth", ["ledger.write"]],
    [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_LIST, "oauth", ["ledger.write"]],
    [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE, "oauth", ["ledger.write"]],
    [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE, "apikey", ["ledger.admin"]],
    [AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE, "oauth", ["ledger.write"]],
  ] as const)(
    "denies %s when its credential ceiling is not met",
    async (action, method, scopes) => {
      const relationships: IRelationshipEvaluator = {
        check: jest.fn(async () => true),
      };
      const service = new AuthorizationService(relationships);
      const resource =
        action === AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE
          ? apiKeyResource("akey_1")
          : userResource("usr_alice");

      const decision = await service.authorize({
        principal: identity(method, "usr_alice", [...scopes]),
        action,
        resource,
      });
      expect(decision).toMatchObject({
        allowed: false,
        reason: "credential_not_permitted",
      });
      expect(relationships.check).not.toHaveBeenCalled();
    },
  );

  it("fails closed for unknown actions", async () => {
    const service = selfService();

    await expect(
      service.authorize({
        principal: identity(),
        action: "user.unknown" as AuthorizationAction,
        resource: userResource("usr_alice"),
      }),
    ).resolves.toMatchObject({ allowed: false, reason: "unknown_action" });
  });

  it("fails closed for malformed or action-incompatible resources", async () => {
    const relationships: IRelationshipEvaluator = {
      check: jest.fn(async () => true),
    };
    const service = new AuthorizationService(relationships);
    const decision = await service.authorize({
      principal: identity("oauth", "usr_alice", ["ledger.admin"]),
      action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
      resource: userResource("usr_alice") as AuthorizationResource,
    });
    expect(decision).toMatchObject({
      allowed: false,
      reason: "unknown_resource",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  it("fails closed as service unavailable when relationship evaluation fails", async () => {
    const relationships: IRelationshipEvaluator = {
      check: async () => {
        throw new Error("unavailable");
      },
    };
    const audit = jest.fn();
    const service = new AuthorizationService(relationships, audit);
    const principal = identity("oauth", "usr_alice", ["ledger.admin"]);

    await expect(
      service.authorize({
        principal,
        action: AUTHORIZATION_ACTIONS.USER_DELETE,
        resource: userResource("usr_alice"),
      }),
    ).rejects.toMatchObject({
      category: ErrorCategory.SERVICE_UNAVAILABLE,
    });
    expect(audit).toHaveBeenCalledWith(
      principal,
      { action: AUTHORIZATION_ACTIONS.USER_DELETE, outcome: "error" },
      "admin",
    );
  });

  it("rechecks relationships for every authorization call", async () => {
    const relationships: IRelationshipEvaluator = {
      check: jest.fn(async () => true),
    };
    const service = new AuthorizationService(relationships);
    const principal = identity("session");
    const input = {
      principal,
      action: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
      resource: userResource(principal.userId),
    };

    await Promise.all([service.authorize(input), service.authorize(input)]);
    expect(relationships.check).toHaveBeenCalledTimes(2);
  });

  it("rechecks and audits every relationship in two identical composite calls", async () => {
    const checkAll = jest.fn(
      async (_checks: readonly RelationshipCheck[]) => true,
    );
    const relationships: IRelationshipEvaluator = {
      check: jest.fn(async (_input: RelationshipCheck) => true),
      checkAll,
    };
    const audit = jest.fn();
    const service = new AuthorizationService(relationships, audit);
    const principal = {
      ...identity("oauth", "usr_alice", ["ledger.write"]),
      ledgerScope: "alice/main",
    };
    const input = {
      principal,
      action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
      resource: [
        tempAssetResource("tmp/usr_alice/receipt.pdf"),
        ledgerResource("alice/main"),
      ],
    } as const;

    await service.authorizeOrThrow(input);
    await service.authorizeOrThrow(input);

    expect(relationships.check).not.toHaveBeenCalled();
    expect(checkAll).toHaveBeenCalledTimes(4);
    expect(checkAll.mock.calls.map(([checks]) => checks.length)).toEqual([
      1, 2, 1, 2,
    ]);
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(
      principal,
      {
        action: input.action,
        outcome: "allowed",
        ledgerId: "alice/main",
      },
      "read",
    );
  });

  it("persists the validated target ledger for every ledger outcome", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = identity("session");

    for (const outcome of ["allowed", "denied", "error"] as const) {
      const service = new AuthorizationService({
        check: async () => {
          if (outcome === "error") throw new Error("source unavailable");
          return outcome === "allowed";
        },
      });
      const decision = service.authorize({
        principal,
        action: AUTHORIZATION_ACTIONS.AI_LEDGER_AGENT,
        resource: ledgerResource("alice/main"),
      });
      if (outcome === "error") {
        await expect(decision).rejects.toMatchObject({
          category: ErrorCategory.SERVICE_UNAVAILABLE,
        });
      } else {
        await decision;
      }
      await new Promise((resolve) => setImmediate(resolve));
    }

    expect(events).toEqual(
      ["allowed", "denied", "error"].map((outcome) =>
        expect.objectContaining({
          op: AUTHORIZATION_ACTIONS.AI_LEDGER_AGENT,
          ledgerId: "alice/main",
          outcome,
        }),
      ),
    );
  });

  it("emits one audit result for every write authorization call", async () => {
    const audit = jest.fn();
    const service = new AuthorizationService(
      { check: async () => true },
      audit,
    );
    const principal = identity("session");
    const input = {
      principal,
      action: AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE,
      resource: userResource("usr_alice"),
    };
    await service.authorize(input);
    await service.authorize(input);
    expect(audit).toHaveBeenCalledTimes(2);
    expect(audit).toHaveBeenCalledWith(
      principal,
      { action: input.action, outcome: "allowed" },
      "write",
    );
  });

  it("audits a credential listing with its transport op, and a pinned refusal with its pin", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = identity("oauth", "usr_alice", ["ledger.admin"]);
    const pinned = { ...principal, ledgerScope: "alice/main" };
    const service = new AuthorizationService({ check: async () => true });
    const list = (caller: Identity) =>
      service.authorizeOrThrow({
        principal: caller,
        action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_LIST,
        resource: userResource(caller.userId),
      });

    await asyncContext.run({ requestId: "req_1" }, () =>
      runWithOperationId("Query.apiKeys", async () => {
        await list(principal);
        await expect(list(pinned)).rejects.toBeInstanceOf(
          AuthorizationDeniedError,
        );
      }),
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toEqual([
      expect.objectContaining({
        op: "Query.apiKeys",
        ledgerId: undefined,
        outcome: "allowed",
      }),
      expect.objectContaining({
        op: "Query.apiKeys",
        ledgerId: "alice/main",
        outcome: "denied",
      }),
    ]);
  });

  it("refuses a credential alone as the full decision does, naming no ledger, and audits it", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const action = AUTHORIZATION_ACTIONS.BANK_CONNECTION_READ;
    const caller = identity("oauth", "usr_alice", ["ledger.read"]);
    const refusal = async (attempt: () => unknown) => {
      const error = await Promise.resolve()
        .then(attempt)
        .then(
          () => undefined,
          (e: unknown) => e,
        );
      if (!(error instanceof AuthorizationDeniedError)) {
        throw new Error("Expected a denial", { cause: error });
      }
      const { resource, ...metadata } = error.metadata ?? {};
      return { resource, metadata, category: error.category };
    };

    const full = await refusal(() =>
      new AuthorizationService({ check: async () => true }).authorizeOrThrow({
        principal: caller,
        action,
        resource: bankConnectionResource("alice/main", "pitm_1"),
      }),
    );
    const alone = await refusal(() =>
      assertCredentialCanAttempt(caller, action),
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(alone).toEqual({ ...full, resource: undefined });
    expect(events).toEqual([
      expect.objectContaining({ op: action, ledgerId: "alice/main" }),
      expect.objectContaining({
        op: action,
        userId: "usr_alice",
        ledgerId: undefined,
        outcome: "denied",
      }),
    ]);
  });

  it("lets a credential that holds the capability attempt, without an audit event", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    for (const caller of [
      identity("session"),
      identity("oauth", "usr_alice", ["ledger.admin"]),
      identity("apikey", "usr_alice", ["ledger.admin"]),
    ]) {
      expect(() =>
        assertCredentialCanAttempt(
          caller,
          AUTHORIZATION_ACTIONS.BANK_CONNECTION_READ,
        ),
      ).not.toThrow();
    }
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual([]);
  });

  it("uses the canonical action when no transport operation context exists", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = identity("oauth", "usr_alice", ["ledger.admin"]);
    const service = selfService();

    await service.authorizeOrThrow({
      principal,
      action: AUTHORIZATION_ACTIONS.USER_DELETE,
      resource: userResource(principal.userId),
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toEqual([
      expect.objectContaining({
        op: AUTHORIZATION_ACTIONS.USER_DELETE,
        outcome: "allowed",
      }),
    ]);
  });

  it("keeps concurrent social operation IDs isolated and audits duplicate roots independently", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = identity("session");
    const service = new AuthorizationService({ check: async () => true });
    const authorize = (op: string, action: AuthorizationAction) =>
      runWithOperationId(op, () =>
        service.authorizeOrThrow({
          principal,
          action,
          resource: ledgerResource("alice/main"),
        }),
      );

    await asyncContext.run({ requestId: "req_social" }, () =>
      Promise.all([
        authorize(
          "GQL Mutation.starLedger",
          AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
        ),
        authorize(
          "GQL Mutation.unstarLedger",
          AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_DELETE,
        ),
        authorize(
          "GQL Mutation.starLedger",
          AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_CREATE,
        ),
      ]),
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(events.map((event) => event.op).sort()).toEqual(
      [
        "GQL Mutation.starLedger",
        "GQL Mutation.starLedger",
        "GQL Mutation.unstarLedger",
      ].sort(),
    );
    expect(events).toHaveLength(3);
    expect(events.every((event) => event.ledgerId === "alice/main")).toBe(true);
  });

  it("keeps concurrent control-plane operation IDs isolated and audits duplicate roots independently", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = identity("session");
    const service = new AuthorizationService({ check: async () => true });
    const authorize = (op: string, action: AuthorizationAction) =>
      runWithOperationId(op, () =>
        service.authorizeOrThrow({
          principal,
          action,
          resource: ledgerResource("alice/main"),
        }),
      );

    await asyncContext.run({ requestId: "req_control" }, () =>
      Promise.all([
        authorize(
          "GQL Mutation.updateLedger",
          AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
        ),
        authorize(
          "GQL Mutation.deleteLedger",
          AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
        ),
        authorize(
          "GQL Mutation.updateLedger",
          AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_UPDATE,
        ),
      ]),
    );
    await new Promise((resolve) => setImmediate(resolve));

    expect(events.map((event) => event.op).sort()).toEqual(
      [
        "GQL Mutation.updateLedger",
        "GQL Mutation.deleteLedger",
        "GQL Mutation.updateLedger",
      ].sort(),
    );
    expect(events).toHaveLength(3);
    expect(events.every((event) => event.ledgerId === "alice/main")).toBe(true);
  });

  it("uses the control-plane canonical action for direct calls", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = identity("session");
    await new AuthorizationService({
      check: async () => true,
    }).authorizeOrThrow({
      principal,
      action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
      resource: ledgerResource("alice/main"),
    });
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual([
      expect.objectContaining({
        op: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
        ledgerId: "alice/main",
        outcome: "allowed",
      }),
    ]);
  });

  it("fails open when the audit hook throws", async () => {
    const principal = identity("session");
    const service = new AuthorizationService(
      { check: async () => true },
      () => {
        throw new Error("audit sink unavailable");
      },
    );
    await expect(
      service.authorizeOrThrow({
        principal,
        action: AUTHORIZATION_ACTIONS.LEDGER_ADMINISTRATION_DELETE,
        resource: ledgerResource("alice/main"),
      }),
    ).resolves.toMatchObject({ allowed: true });
  });

  describe("a CLI sign-in", () => {
    const cliSession: Identity = { ...identity("session"), cli: true };
    const browserSession: Identity = { ...identity("session"), cli: false };
    const ACCOUNT_ACTIONS = Object.values(AUTHORIZATION_ACTIONS).filter(
      (action) => action.startsWith("user."),
    );
    const targetOf = (action: AuthorizationAction) =>
      action === AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE
        ? apiKeyResource("akey_1")
        : userResource("usr_alice");
    const allowed = async (principal: Identity, action: AuthorizationAction) =>
      (
        await new AuthorizationService({ check: async () => true }).authorize({
          principal,
          action,
          resource: targetOf(action),
        })
      ).allowed;

    // The whole list, so an account action added later is decided here.
    it("is refused exactly the account actions that belong to a browser", async () => {
      const refused: AuthorizationAction[] = [];
      for (const action of ACCOUNT_ACTIONS) {
        expect([action, await allowed(browserSession, action)]).toEqual([
          action,
          true,
        ]);
        if (!(await allowed(cliSession, action))) refused.push(action);
      }
      expect(refused.sort()).toEqual(
        [
          AUTHORIZATION_ACTIONS.USER_PROFILE_UPDATE,
          AUTHORIZATION_ACTIONS.USER_DELETE,
          AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
          AUTHORIZATION_ACTIONS.USER_BILLING_STORE_PURCHASE_CONFIRM,
          AUTHORIZATION_ACTIONS.USER_BILLING_CHECKOUT_CREATE,
          AUTHORIZATION_ACTIONS.USER_BILLING_PORTAL_CREATE,
          AUTHORIZATION_ACTIONS.USER_BILLING_SUBSCRIPTION_CANCEL,
          AUTHORIZATION_ACTIONS.USER_BILLING_SUBSCRIPTION_RESUME,
          AUTHORIZATION_ACTIONS.USER_BILLING_SUBSCRIPTION_UPGRADE,
          AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_PREVIEW,
          AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_APPLY,
          AUTHORIZATION_ACTIONS.USER_BILLING_PLAN_CHANGE_CANCEL,
        ].sort(),
      );
    });

    it("is told to use a browser, before any relationship read", async () => {
      const relationships = { check: jest.fn(async () => true) };
      await expect(
        new AuthorizationService(relationships).authorizeOrThrow({
          principal: cliSession,
          action: AUTHORIZATION_ACTIONS.USER_PUBLIC_KEYS_CREATE,
          resource: userResource("usr_alice"),
        }),
      ).rejects.toMatchObject({
        category: ErrorCategory.FORBIDDEN,
        metadata: {
          reason: "credential_not_permitted",
          hint: expect.stringContaining("browser"),
        },
      });
      expect(relationships.check).not.toHaveBeenCalled();
    });

    it.each([
      AUTHORIZATION_ACTIONS.LEDGER_FILES_WRITE,
      ...LEDGER_ADMIN_ACTIONS.map(([action]) => action),
    ])("keeps %s on a ledger", async (action) => {
      await expect(
        new AuthorizationService({ check: async () => true }).authorize({
          principal: cliSession,
          action,
          resource: ledgerResource("alice/main"),
        }),
      ).resolves.toMatchObject({ allowed: true });
    });
  });

  it("returns actionable credential denial messages", async () => {
    const service = new AuthorizationService({ check: async () => true });
    await expect(
      service.authorizeOrThrow({
        principal: identity("oauth", "usr_alice", ["ledger.write"]),
        action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE,
        resource: userResource("usr_alice"),
      }),
    ).rejects.toThrow('requires the "ledger.admin" scope');
    await expect(
      service.authorizeOrThrow({
        principal: identity("apikey", "usr_alice", ["ledger.admin"]),
        action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_CREATE,
        resource: userResource("usr_alice"),
      }),
    ).rejects.toThrow("An API key cannot mint another API key");
  });

  it("throws a structured denial for resolver callers", async () => {
    const service = selfService();

    await expect(
      service.authorizeOrThrow({
        principal: identity("apikey"),
        action: AUTHORIZATION_ACTIONS.USER_DELETE,
        resource: userResource("usr_alice"),
      }),
    ).rejects.toBeInstanceOf(AuthorizationDeniedError);
  });

  it("conceals missing and foreign API-key ownership as not found", async () => {
    const service = new AuthorizationService({ check: async () => false });
    const denied = service.authorizeOrThrow({
      principal: identity("oauth", "usr_alice", ["ledger.admin"]),
      action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
      resource: apiKeyResource("akey_unknown"),
    });
    await expect(denied).rejects.toMatchObject({
      category: ErrorCategory.NOT_FOUND,
    });
  });

  it("conceals a blank API-key locator as not found", async () => {
    const service = new AuthorizationService({ check: async () => true });
    const denied = service.authorizeOrThrow({
      principal: identity("oauth", "usr_alice", ["ledger.admin"]),
      action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
      resource: apiKeyResource(" "),
    });
    await expect(denied).rejects.toMatchObject({
      category: ErrorCategory.NOT_FOUND,
    });
  });

  it("does not conceal an API-key credential denial as not found", async () => {
    const service = new AuthorizationService({ check: async () => false });
    const denied = service.authorizeOrThrow({
      principal: identity("oauth", "usr_alice", ["ledger.write"]),
      action: AUTHORIZATION_ACTIONS.USER_CREDENTIALS_REVOKE,
      resource: apiKeyResource("akey_1"),
    });
    await expect(denied).rejects.toMatchObject({
      category: ErrorCategory.FORBIDDEN,
      message: 'This operation requires the "ledger.admin" scope',
    });
  });

  // w23-routine/143: the concealed temp-asset denial names the key re-check, not
  // the ledgers/files/entries fallback — one concealment covers the
  // resource and the parse/insert tools alike.
  it("conceals a foreign temp-asset key as not found with a re-check hint", async () => {
    const service = new AuthorizationService({ check: async () => false });
    const denied = service.authorizeOrThrow({
      principal: identity("oauth", "usr_alice", ["ledger.read"]),
      action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
      resource: [
        tempAssetResource("tmp/usr_bob/receipt.pdf"),
        ledgerResource("alice/main"),
      ],
    });
    await expect(denied).rejects.toMatchObject({
      category: ErrorCategory.NOT_FOUND,
      message: "Temporary asset not found",
      metadata: { hint: TEMP_ASSET_NOT_FOUND_HINT },
    });
  });

  // w23-routine/143: the concealed bank denial points at the connection listing.
  it("conceals an unknown bank connection as not found with a listing hint", async () => {
    const service = new AuthorizationService({ check: async () => false });
    const denied = service.authorizeOrThrow({
      principal: identity("oauth", "usr_alice", ["ledger.admin"]),
      action: AUTHORIZATION_ACTIONS.BANK_ACCOUNTS_READ,
      resource: bankConnectionResource("alice/main", "pitm_bogus"),
    });
    await expect(denied).rejects.toMatchObject({
      category: ErrorCategory.NOT_FOUND,
      message: "Bank connection not found",
      metadata: { hint: BANK_NOT_FOUND_HINT },
    });
  });

  // A concealed refusal reads exactly as the miss it stands in for.
  it.each<[string, AuthorizationAction, AuthorizationTarget, unknown]>([
    [
      "ledger",
      AUTHORIZATION_ACTIONS.LEDGER_METADATA_READ,
      ledgerResource("bob/private"),
      undefined,
    ],
    [
      "bank connection",
      AUTHORIZATION_ACTIONS.BANK_CONNECTION_READ,
      bankConnectionResource("bob/private", "pitm_1"),
      { hint: BANK_NOT_FOUND_HINT },
    ],
    [
      "temporary asset",
      AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_PARSE,
      [
        tempAssetResource("tmp/usr_bob/receipt.pdf"),
        ledgerResource("alice/main"),
      ],
      { hint: TEMP_ASSET_NOT_FOUND_HINT },
    ],
  ])(
    "carries nothing but its hint when it conceals a %s",
    async (_type, action, resource, metadata) => {
      const denied = await new AuthorizationService({
        check: async () => false,
      })
        .authorizeOrThrow({
          principal: identity("oauth", "usr_alice", [
            "ledger.read",
            "ledger.write",
            "ledger.admin",
          ]),
          action,
          resource,
        })
        .catch((error: unknown) => error);
      expect(denied).toBeInstanceOf(AuthorizationDeniedError);
      expect(denied).toMatchObject({ category: ErrorCategory.NOT_FOUND });
      expect((denied as AuthorizationDeniedError).metadata).toEqual(metadata);
    },
  );

  it("still says why when it refuses openly", async () => {
    const denied = await new AuthorizationService({ check: async () => false })
      .authorizeOrThrow({
        principal: identity("oauth", "usr_alice", ["ledger.read"]),
        action: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
        resource: userResource("usr_bob"),
      })
      .catch((error: unknown) => error);
    expect(denied).toMatchObject({
      category: ErrorCategory.FORBIDDEN,
      metadata: {
        action: AUTHORIZATION_ACTIONS.USER_PROFILE_READ,
        resource: userResource("usr_bob"),
        reason: "relationship_denied",
        resourceType: "user",
      },
    });
  });

  it("protects AI usage as an exact-self read", async () => {
    const relationships = {
      check: jest.fn(async (_input: RelationshipCheck) => true),
    };
    const principal = identity("oauth", "usr_alice", ["ledger.read"]);
    const resource = userResource(principal.userId);

    await expect(
      new AuthorizationService(relationships).authorizeOrThrow({
        principal,
        action: AUTHORIZATION_ACTIONS.USER_AI_USAGE_READ,
        resource,
      }),
    ).resolves.toMatchObject({ allowed: true });
    expect(relationships.check).toHaveBeenCalledWith({
      user: resource,
      relation: USER_RELATIONSHIPS.OWNER,
      object: resource,
    });
  });

  it.each([
    AUTHORIZATION_ACTIONS.BANK_TRANSACTION_CATEGORIES_SUGGEST,
    AUTHORIZATION_ACTIONS.BANK_ACCOUNT_MAPPING_SUGGEST,
  ])(
    "composes bank, ledger-read, and AI authority once for %s",
    async (action) => {
      const relationships = {
        check: jest.fn(async (_input: RelationshipCheck) => true),
      };
      const resource = bankConnectionResource("alice/main", "pitm_1");

      await expect(
        new AuthorizationService(relationships).authorizeOrThrow({
          principal: identity("oauth", "usr_alice", ["ledger.read"]),
          action,
          resource,
        }),
      ).resolves.toMatchObject({ allowed: true });
      expect(
        relationships.check.mock.calls.map(([check]) => check.relation),
      ).toEqual([
        LEDGER_RELATIONSHIPS.READ_BANK_CONNECTIONS,
        LEDGER_RELATIONSHIPS.READ_CONTENTS,
        LEDGER_RELATIONSHIPS.WRITE_AI,
      ]);
    },
  );

  it("requires both bank-control and ledger-content relationships for transaction writes", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const service = new AuthorizationService(relationships);
    const principal = identity("oauth", "usr_alice", ["ledger.write"]);
    const resource = bankConnectionResource("alice/main", "pitm_1");

    await expect(
      service.authorizeOrThrow({
        principal,
        action: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SUBMIT,
        resource,
      }),
    ).resolves.toMatchObject({ allowed: true });
    expect(
      (relationships.check as jest.Mock).mock.calls.map(
        ([check]) => check.relation,
      ),
    ).toEqual(["can_write_bank_connections", "can_write_contents"]);
  });

  it("denies a composite bank action when either relationship is missing", async () => {
    const relationships = {
      check: jest.fn().mockResolvedValueOnce(true).mockResolvedValueOnce(false),
    };
    const decision = await new AuthorizationService(relationships).authorize({
      principal: identity("apikey", "usr_alice", ["ledger.write"]),
      action: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_DELETE,
      resource: bankConnectionResource("alice/main", ["pitm_1", "pitm_2"]),
    });
    expect(decision).toMatchObject({
      allowed: false,
      reason: "relationship_denied",
    });
    expect(relationships.check).toHaveBeenCalledTimes(2);
  });

  it("keeps Plaid Link interactive and rejects API keys before source work", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const service = new AuthorizationService(relationships);
    await expect(
      service.authorizeOrThrow({
        principal: identity("apikey", "usr_alice", ["ledger.admin"]),
        action: AUTHORIZATION_ACTIONS.BANK_LINK_CREATE,
        resource: bankConnectionResource("alice/main"),
      }),
    ).rejects.toThrow("Plaid Link requires an interactive signed-in client");
    expect(relationships.check).not.toHaveBeenCalled();
  });

  it("accepts only runtime-issued background provenance for allowed bank actions", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const service = new AuthorizationService(relationships);
    const principal = plaidBackgroundPrincipal("usr_alice", "plaid_scheduler");
    await expect(
      service.authorizeOrThrow({
        principal,
        action: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
        resource: bankConnectionResource("alice/main", "pitm_1"),
      }),
    ).resolves.toMatchObject({ allowed: true });

    const forged = { ...principal };
    await expect(
      service.authorize({
        principal: forged as never,
        action: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
        resource: bankConnectionResource("alice/main", "pitm_1"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
  });

  it("persists background provenance and the bound ledger in authorization audit", async () => {
    const events: AuditEvent[] = [];
    setAuditSink(async (event) => {
      events.push(event);
    });
    const principal = plaidBackgroundPrincipal("usr_alice", "plaid_webhook");
    const service = new AuthorizationService({ check: async () => true });

    await service.authorizeOrThrow({
      principal,
      action: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
      resource: bankConnectionResource("alice/main", "pitm_1"),
    });
    await new Promise((resolve) => setImmediate(resolve));

    expect(events).toEqual([
      expect.objectContaining({
        op: AUTHORIZATION_ACTIONS.BANK_TRANSACTIONS_SYNC,
        userId: "usr_alice",
        method: "plaid_webhook",
        ledgerId: "alice/main",
        outcome: "allowed",
      }),
    ]);
  });

  it("does not let scheduler provenance apply webhook item mutations", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const service = new AuthorizationService(relationships);
    await expect(
      service.authorize({
        principal: plaidBackgroundPrincipal("usr_alice", "plaid_scheduler"),
        action: AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ITEM_APPLY,
        resource: bankConnectionResource("alice/main", "pitm_1"),
      }),
    ).resolves.toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });

  describe("removing a bank from which its user has taken access away", () => {
    const revoke = (principal: AuthorizationPrincipal, ledger = "alice/main") =>
      ({
        principal,
        action: AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ACCESS_REVOKE,
        resource: bankConnectionResource(ledger, "pitm_1"),
      }) as const;
    const webhook = () =>
      plaidBackgroundPrincipal("usr_alice", "plaid_webhook");

    it("asks whose bank it is, and nothing of the ledger", async () => {
      const check = jest.fn(async () => true);

      await expect(
        new AuthorizationService({ check }).authorize(revoke(webhook())),
      ).resolves.toMatchObject({ allowed: true });

      expect(check.mock.calls).toEqual([
        [
          {
            user: userResource("usr_alice"),
            relation: BANK_CONNECTION_RELATIONSHIPS.OWNER,
            object: bankConnectionResource("alice/main", "pitm_1"),
          },
        ],
      ]);
    });

    // What a former administrator could ask for with any credential of theirs.
    it.each<[string, AuthorizationPrincipal]>([
      ["a session", identity("session")],
      ["an OAuth token", identity("oauth", "usr_alice", ["ledger.admin"])],
      ["an API key", identity("apikey", "usr_alice", ["ledger.admin"])],
      ["a system job", systemIdentity("usr_alice")],
      ["nobody", anonymousPrincipal()],
      [
        "the sync job",
        plaidBackgroundPrincipal("usr_alice", "plaid_scheduler"),
      ],
      ["a copy of the webhook's principal", { ...webhook() }],
    ])("is refused to %s", async (_who, principal) => {
      const relationships = { check: jest.fn(async () => true) };

      await expect(
        new AuthorizationService(relationships).authorize(revoke(principal)),
      ).resolves.toMatchObject({
        allowed: false,
        reason: "credential_not_permitted",
      });
      expect(relationships.check).not.toHaveBeenCalled();
    });

    it("records a refusal too, by number when the ledger is gone", async () => {
      const audit = jest.fn();
      const service = new AuthorizationService(
        { check: async () => false },
        audit,
      );

      await expect(
        service.authorize(revoke(webhook(), "42")),
      ).resolves.toMatchObject({
        allowed: false,
        reason: "relationship_denied",
      });
      expect(audit).toHaveBeenCalledWith(
        expect.anything(),
        {
          action: AUTHORIZATION_ACTIONS.BANK_WEBHOOK_ACCESS_REVOKE,
          outcome: "denied",
          ledgerId: "42",
        },
        "write",
      );
    });
  });

  it("enforces a delegated credential ledger pin on encoded bank resources", async () => {
    const relationships = { check: jest.fn(async () => true) };
    const principal = {
      ...identity("oauth", "usr_alice", ["ledger.admin"]),
      ledgerScope: "alice/allowed",
    };
    const decision = await new AuthorizationService(relationships).authorize({
      principal,
      action: AUTHORIZATION_ACTIONS.BANK_CONNECTIONS_LIST,
      resource: bankConnectionResource("alice/other"),
    });
    expect(decision).toMatchObject({
      allowed: false,
      reason: "credential_not_permitted",
    });
    expect(relationships.check).not.toHaveBeenCalled();
  });
});
