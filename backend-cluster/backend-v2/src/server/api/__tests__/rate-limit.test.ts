const counter = jest.fn();
jest.mock("@/foundation/redis/redis-counter", () => ({
  incrementInWindow: (...args: unknown[]) => counter(...args),
}));

import {
  ANONYMOUS_BUDGETS,
  CLASS_BUDGETS,
  OP_BUDGETS,
  anonymousFamily,
  budgetFor,
  consume,
  consumeAnonymous,
  enforceRateLimit,
  MCP_HANDSHAKE_OP_ID,
  MCP_TRANSPORT_OP_ID,
  clearRouteRateLimitPolicies,
  clearRateLimitShadows,
  rateLimitChargesFor,
  setRouteRateLimitPolicy,
} from "../rate-limit";
import { RateLimitedError } from "@/shared/errors";
import type { Identity } from "../identity";
import { classifyOp } from "../op-class";

/**
 * The limiter that replaced two hand-attached in-process ones.
 *
 * The properties worth pinning are the ones the old design got wrong: budgets
 * that follow the credential rather than the surface, writes costing more than
 * reads, and a store outage that does not become an API outage.
 */

const token: Identity = {
  userId: "usr_1",
  method: "oauth",
  scopes: new Set(["ledger.read"]),
  tokenId: "tok_1",
};

const session: Identity = {
  userId: "usr_1",
  method: "session",
  scopes: new Set(),
};

/** Answer the Nth call with a given count. */
const respond = (count: number, resetInMs = 60_000) =>
  counter.mockResolvedValueOnce({ count, resetInMs });

beforeEach(() => {
  counter.mockReset();
  clearRateLimitShadows();
});
afterEach(() => jest.restoreAllMocks());

describe("budgets", () => {
  it("gives writes a much smaller budget than reads", () => {
    expect(CLASS_BUDGETS.write.max).toBeLessThan(CLASS_BUDGETS.read.max);
    expect(CLASS_BUDGETS.admin.max).toBeLessThanOrEqual(
      CLASS_BUDGETS.write.max,
    );
  });

  it("prefers a per-op override to the class budget", () => {
    const opId = "GQL Mutation.generateTempAssetUploadUrl";
    expect(budgetFor(opId, classifyOp(opId))).toEqual(OP_BUDGETS[opId]);
    expect(
      budgetFor(
        "GQL Mutation.somethingElse",
        classifyOp("GQL Mutation.somethingElse"),
      ),
    ).toEqual(CLASS_BUDGETS.write);
  });

  it("preserves admin budgets for API-key list and revoke on every surface", () => {
    // The grouped MCP tool is absent here on purpose: it carries the stricter
    // 5/minute create-key override rather than the class budget (w2/m27).
    const operations = [
      "GQL Query.apiKeys",
      "REST GET /api-gateway/v1/api-keys",
      "GQL Mutation.revokeApiKey",
      "REST DELETE /api-gateway/v1/api-keys/{id}",
    ];
    for (const opId of operations) {
      const classification = classifyOp(opId);
      expect(classification.class).toBe("admin");
      expect(budgetFor(opId, classification)).toEqual(CLASS_BUDGETS.admin);
    }
  });

  it("preserves the destructive admin budget for every ledger control-plane verb", () => {
    for (const opId of [
      "GQL Mutation.createLedger",
      "GQL Mutation.updateLedger",
      "GQL Mutation.deleteLedger",
      "GQL Query.listPublicKeys",
      "GQL Query.getPublicKey",
      "GQL Mutation.createPublicKey",
      "GQL Mutation.deletePublicKey",
      "GQL Query.listLedgerCollaborators",
      "GQL Query.getLedgerCollaboratorPermission",
      "GQL Mutation.addOrUpdateLedgerCollaborator",
      "GQL Mutation.deleteLedgerCollaborator",
      "GQL Mutation.leaveLedger",
    ]) {
      const classification = classifyOp(opId);
      expect(classification.class).toBe("admin");
      expect(budgetFor(opId, classification)).toEqual(CLASS_BUDGETS.admin);
    }
  });

  it("keeps the five-per-minute create-key override on every surface", () => {
    for (const opId of [
      "GQL Mutation.createApiKey",
      "REST POST /api-gateway/v1/api-keys",
    ]) {
      expect(budgetFor(opId, classifyOp(opId))).toEqual({
        windowMs: 60_000,
        max: 5,
      });
    }
  });

  it("preserves every billing operation's legacy 300-per-minute budget", () => {
    for (const opId of [
      "GQL Query.allTierQuotas",
      "GQL Query.subscriptionStatus",
      "GQL Mutation.createSubscriptionSession",
      "GQL Mutation.createStripePortalSession",
      "GQL Mutation.cancelSubscription",
      "GQL Mutation.resumeSubscription",
      "GQL Mutation.upgradeSubscription",
      "GQL Query.previewPlanChange",
      "GQL Mutation.changePlan",
      "GQL Mutation.cancelScheduledPlanChange",
    ]) {
      expect(budgetFor(opId, classifyOp(opId))).toEqual({
        windowMs: 60_000,
        max: 300,
      });
    }
  });

  it("preserves social budgets while reachability moves to public/PDP classes", () => {
    for (const opId of [
      "GQL Query.getFeed",
      "GQL Query.getUserProfile",
      "GQL Query.getUserFollowers",
      "GQL Query.getUserFollowing",
      "GQL Query.getUserStarredRepos",
      "GQL Mutation.followUser",
      "GQL Mutation.unfollowUser",
    ]) {
      expect(budgetFor(opId, classifyOp(opId))).toEqual({
        windowMs: 60_000,
        max: 300,
      });
    }
    for (const opId of [
      "GQL Mutation.starLedger",
      "GQL Mutation.unstarLedger",
    ]) {
      expect(budgetFor(opId, classifyOp(opId))).toEqual(CLASS_BUDGETS.write);
    }
  });

  it("limits REST and MCP archive downloads to 30 per minute", () => {
    // The legacy archive resource left MCP in w2/m27 (compat-only exemption,
    // REST twin kept), so only the canonical resource remains here.
    for (const opId of [
      "REST GET /api-gateway/v1/ledgers/{owner}/{name}/archive/{archive}",
      "REST GET /api-gateway/ledgers/{ledgerId}/archive/{archive}",
      "REST GET /api-gateway/mcp/archive/{owner}/{name}/{archive}",
      "MCP resource:ledgerArchive",
    ]) {
      expect(budgetFor(opId, classifyOp(opId))).toEqual({
        windowMs: 60_000,
        max: 30,
      });
    }
    expect(
      budgetFor("GQL Query.listLedgers", classifyOp("GQL Query.listLedgers")),
    ).toEqual(CLASS_BUDGETS.read);
  });

  it("keeps the anonymous intakes on separate budgets", () => {
    expect(anonymousFamily("/API-GATEWAY/V1/CLI-SESSIONS/code/")).toBe(
      "device-poll",
    );
    expect(anonymousFamily("/api-gateway/v1/cli-sessions/code/extra")).toBe(
      "default",
    );
    // The device code in the body: polling is still polling, and redeeming
    // is not, whichever spelling carries the code.
    expect(anonymousFamily("/API-GATEWAY/V1/CLI-SESSIONS/POLL/")).toBe(
      "device-poll",
    );
    expect(anonymousFamily("/api-gateway/v1/cli-sessions/consume")).toBe(
      "default",
    );
    expect(anonymousFamily("/API-GATEWAY/V1/CLI-SESSIONS/CONSUME/")).toBe(
      "default",
    );
    expect(anonymousFamily("/api-gateway/v1/cli-sessions/code/consume")).toBe(
      "default",
    );
    expect(
      anonymousFamily("/API-GATEWAY/V1/LEDGERS/owner/books/ARCHIVE/main.zip/"),
    ).toBe("archive");
    expect(
      anonymousFamily(
        "/api-gateway/v1/ledgers/owner/books/archive/main.zip/extra",
      ),
    ).toBe("default");
    expect(anonymousFamily("/API-GATEWAY/OAUTH/authorize/")).toBe("oauth");
    expect(anonymousFamily("/API-GATEWAY/STRIPE/WEBHOOK/")).toBe("webhook");
    expect(anonymousFamily("/api-gateway/oauth/token")).toBe("oauth");
    expect(anonymousFamily("/.well-known/oauth-protected-resource")).toBe(
      "oauth",
    );
    expect(anonymousFamily("/api-gateway/stripe/webhook")).toBe("webhook");
    expect(
      anonymousFamily("/api-gateway/store-billing/app-store/notifications"),
    ).toBe("webhook");
    expect(
      anonymousFamily("/api-gateway/store-billing/google-play/notifications"),
    ).toBe("webhook");
    expect(
      anonymousFamily("/api-gateway/v1/ledgers/alice/main/archive/main.zip"),
    ).toBe("archive");
    expect(
      anonymousFamily("/api-gateway/ledgers/alice%2Fmain/archive/main.tar.gz"),
    ).toBe("archive");
    expect(anonymousFamily("/api-gateway/v1/ledgers")).toBe("default");
    // A flood against one must not be able to exhaust another.
    expect(new Set(Object.keys(ANONYMOUS_BUDGETS)).size).toBe(6);
  });
});

/**
 * w2/m28:t004. One agent session is dozens of POSTs to one path, and the MCP
 * transport op was unclassified — so it fell to the write-class default and a
 * 55-call session of mostly reads hit 429 mid-conversation, throwing the SDK
 * client out of the session.
 *
 * The JSON-RPC half of this moved to the mount that speaks it (w2/014); what
 * stays here is the budgets, which are this module's business.
 */
describe("the MCP transport", () => {
  it("gets a read-class budget rather than the write-class default", () => {
    expect(OP_BUDGETS[MCP_TRANSPORT_OP_ID].max).toBe(CLASS_BUDGETS.read.max);
    expect(OP_BUDGETS[MCP_TRANSPORT_OP_ID].max).toBeGreaterThan(
      CLASS_BUDGETS.write.max,
    );
  });

  it("gives the handshake its own bucket — generous, but not free", () => {
    // The exemption it replaces was total, so unlimited `{"method":"ping"}`
    // posts cost a credential nothing at the one limiter that is meant to be
    // unbypassable (w2/014).
    const handshake = OP_BUDGETS[MCP_HANDSHAKE_OP_ID];
    expect(handshake).toBeDefined();
    expect(handshake.max).toBeGreaterThan(OP_BUDGETS[MCP_TRANSPORT_OP_ID].max);
    expect(Number.isFinite(handshake.max)).toBe(true);
  });
});

/**
 * w2/014 — a mount decides which op its request spends; the limiter only
 * looks the answer up.
 */
describe("route rate-limit policies", () => {
  afterEach(() => clearRouteRateLimitPolicies());

  it("charges a request one unit of its own op when no mount registered one", () => {
    expect(
      rateLimitChargesFor("REST POST /whatever", { method: "ping" }),
    ).toEqual([{ opId: "REST POST /whatever", units: 1 }]);
  });

  it("lets the mount redirect the charge to another op", () => {
    setRouteRateLimitPolicy("REST POST /mount", (body) => [
      {
        opId:
          (body as { method?: string })?.method === "ping"
            ? "REST POST /mount#cheap"
            : "REST POST /mount",
        units: 1,
      },
    ]);
    expect(rateLimitChargesFor("REST POST /mount", { method: "ping" })).toEqual(
      [{ opId: "REST POST /mount#cheap", units: 1 }],
    );
    expect(rateLimitChargesFor("REST POST /mount", { method: "work" })).toEqual(
      [{ opId: "REST POST /mount", units: 1 }],
    );
  });

  it("lets the mount charge several units, across several ops", () => {
    const charges = [
      { opId: "REST POST /mount#cheap", units: 3 },
      { opId: "REST POST /mount", units: 2 },
    ];
    setRouteRateLimitPolicy("REST POST /mount", () => charges);
    expect(rateLimitChargesFor("REST POST /mount", [])).toEqual(charges);
  });

  it.each([
    ["no charge at all", []],
    ["zero units", [{ opId: "REST POST /mount#cheap", units: 0 }]],
    ["a fraction of a unit", [{ opId: "REST POST /mount#cheap", units: 0.5 }]],
    [
      "one charge of zero beside a real one",
      [
        { opId: "REST POST /mount#cheap", units: 4 },
        { opId: "REST POST /mount", units: -1 },
      ],
    ],
  ])("cannot exempt a request with %s", (_, charges) => {
    setRouteRateLimitPolicy("REST POST /mount", () => charges);
    expect(rateLimitChargesFor("REST POST /mount", {})).toEqual([
      { opId: "REST POST /mount", units: 1 },
    ]);
  });

  it("only applies a policy to the mount that registered it", () => {
    setRouteRateLimitPolicy("REST POST /mount", () => [
      { opId: "REST POST /free", units: 1 },
    ]);
    expect(rateLimitChargesFor("REST POST /other", {})).toEqual([
      { opId: "REST POST /other", units: 1 },
    ]);
  });
});

describe("charging", () => {
  it("charges a token against both its user's total and its own sub-budget", async () => {
    respond(1);
    await consume({ opId: "GQL Query.x", identity: token, ip: "1.2.3.4" });
    expect(counter).toHaveBeenCalledWith(
      expect.stringContaining("tok:tok_1"),
      expect.any(Number),
      1,
    );
    expect(counter).toHaveBeenCalledWith(
      expect.stringContaining("usr:usr_1"),
      expect.any(Number),
      1,
    );
    expect(counter).toHaveBeenCalledTimes(2);
  });

  it("charges a session against its user", async () => {
    respond(1);
    await consume({ opId: "GQL Query.x", identity: session, ip: "1.2.3.4" });
    expect(counter).toHaveBeenCalledWith(
      expect.stringContaining("usr:usr_1"),
      expect.any(Number),
      1,
    );
  });

  it("charges an anonymous caller by IP", async () => {
    respond(1);
    await consume({ opId: "GQL Query.x", ip: "1.2.3.4" });
    expect(counter).toHaveBeenCalledWith(
      expect.stringContaining("ip:1.2.3.4"),
      expect.any(Number),
      1,
    );
  });

  it("separates the same caller's budgets per op", async () => {
    respond(1);
    respond(1);
    await consume({ opId: "GQL Query.a", identity: token, ip: "ip" });
    await consume({ opId: "GQL Query.b", identity: token, ip: "ip" });
    const [first] = counter.mock.calls[0];
    const [second] = counter.mock.calls[2];
    expect(first).not.toEqual(second);
  });

  it("charges every surface's spelling of one verb to one counter", async () => {
    // Two aliases, one 5/minute operation — otherwise rotating surfaces
    // would turn the deliberate createApiKey override into 10/minute.
    respond(1);
    respond(2);
    await consume({
      opId: "GQL Mutation.createApiKey",
      identity: token,
      ip: "ip",
    });
    await consume({
      opId: "REST POST /api-gateway/v1/api-keys",
      identity: token,
      ip: "ip",
    });
    const keys = new Set(counter.mock.calls.map(([key]) => key));
    expect(keys.size).toBe(2);
  });

  it.each([
    [
      "Query.getCliAuthSession",
      "REST POST /api-gateway/v1/cli-sessions/poll",
      "REST GET /api-gateway/v1/cli-sessions/{deviceCode}",
    ],
    [
      "Mutation.consumeCliAuthSession",
      "REST POST /api-gateway/v1/cli-sessions/consume",
      "REST POST /api-gateway/v1/cli-sessions/{deviceCode}/consume",
    ],
  ])(
    "charges %s's GraphQL field, body route and deprecated path route to one counter",
    async (verb, ...routes) => {
      // Moving to the old URL must not buy a second allowance.
      for (const opId of [`GQL ${verb}`, ...routes]) {
        respond(1);
        await consume({ opId, identity: session, ip: "ip" });
        expect(budgetFor(opId, classifyOp(opId))).toEqual(
          CLASS_BUDGETS["session-only"],
        );
      }
      expect(new Set(counter.mock.calls.map(([key]) => key))).toEqual(
        new Set([`ratelimit:usr:usr_1:verb:${verb}`]),
      );
    },
  );

  it("follows a per-op override to aliases that never spelled it", async () => {
    // The 10/minute temp-upload budget is declared once, on the GraphQL alias.
    // The REST route and MCP tool share its counter, so they must share its
    // max as well — a shared count judged against different maxes would refuse
    // on one surface what it allows on another.
    for (const opId of [
      "GQL Mutation.generateTempAssetUploadUrl",
      "REST POST /api-gateway/v1/temp-assets/upload-url",
      "MCP generateTempAssetUploadUrl",
    ]) {
      expect(budgetFor(opId, classifyOp(opId))).toEqual({
        windowMs: 60_000,
        max: 10,
      });
    }
  });

  it("shares one counter between canonical and compatibility archive routes", async () => {
    respond(1);
    respond(2);
    await consume({
      opId: "REST GET /api-gateway/v1/ledgers/{owner}/{name}/archive/{archive}",
      identity: token,
      ip: "ip",
    });
    await consume({
      opId: "REST GET /api-gateway/ledgers/{ledgerId}/archive/{archive}",
      identity: token,
      ip: "ip",
    });
    const [first] = counter.mock.calls[0];
    const [second] = counter.mock.calls[2];
    expect(first).toEqual(second);
    expect(first).toContain("REST archive-download");
  });

  it("charges anonymous archive downloads to their own 30-per-minute bucket", async () => {
    respond(ANONYMOUS_BUDGETS.archive.max + 1);
    await expect(
      consumeAnonymous({
        path: "/api-gateway/ledgers/alice%2Fmain/archive/main.zip",
        ip: "1.2.3.4",
      }),
    ).resolves.toMatchObject({
      allowed: false,
      budget: { windowMs: 60_000, max: 30 },
    });
    expect(counter).toHaveBeenCalledWith(
      "ratelimit:anon:archive:1.2.3.4",
      60_000,
      1,
    );
  });
});

describe("refusal", () => {
  // A classified read op: `classifyOp` defaults an unknown op to `write`, so a
  // made-up op id would silently be tested against the write budget.
  const READ_OP = "GQL Query.listLedgers";

  it("gives an unclassified op the write budget, not the read one", async () => {
    respond(CLASS_BUDGETS.write.max + 1);
    await expect(
      consume({ opId: "GQL Query.neverHeardOfIt", identity: token, ip: "ip" }),
    ).resolves.toMatchObject({ allowed: false, budget: CLASS_BUDGETS.write });
  });

  it("allows up to the budget and refuses past it", async () => {
    respond(CLASS_BUDGETS.read.max);
    await expect(
      consume({ opId: READ_OP, identity: token, ip: "ip" }),
    ).resolves.toMatchObject({ allowed: true });

    respond(CLASS_BUDGETS.read.max + 1);
    await expect(
      consume({ opId: READ_OP, identity: token, ip: "ip" }),
    ).resolves.toMatchObject({ allowed: false });
  });

  it("throws with a retry-after a client can act on", async () => {
    respond(CLASS_BUDGETS.read.max + 1, 30_000);
    await expect(
      enforceRateLimit({ opId: READ_OP, identity: token, ip: "ip" }),
    ).rejects.toMatchObject({
      metadata: { retryAfter: 60 },
    });
  });

  it("refuses with a RateLimitedError, which every surface already renders", async () => {
    respond(CLASS_BUDGETS.read.max + 1);
    await expect(
      enforceRateLimit({ opId: READ_OP, identity: token, ip: "ip" }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("never reports a retry-after of zero", async () => {
    respond(CLASS_BUDGETS.read.max + 1, 10);
    const decision = await consume({
      opId: READ_OP,
      identity: token,
      ip: "ip",
    });
    expect(decision.retryAfterSeconds).toBeGreaterThanOrEqual(1);
  });
});

describe("store outage", () => {
  it("keeps valid sessions usable within bounded local budgets during an outage", async () => {
    counter.mockResolvedValue(undefined);
    await expect(
      consume({ opId: "GQL Query.x", identity: token, ip: "ip" }),
    ).resolves.toMatchObject({ allowed: true });
    await expect(
      enforceRateLimit({ opId: "GQL Query.x", identity: token, ip: "ip" }),
    ).resolves.toBeUndefined();
    await expect(
      consumeAnonymous({ path: "/api-gateway/v1/ledgers", ip: "ip" }),
    ).resolves.toMatchObject({ allowed: true });
  });
});

it("alternating REST and MCP archive aliases cannot reset the shared budget", async () => {
  const counts = new Map<string, number>();
  counter.mockImplementation(async (key: string) => {
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    return { count, resetInMs: 60000 };
  });
  const aliases = [
    "REST GET /api-gateway/v1/ledgers/{owner}/{name}/archive/{archive}",
    "MCP resource:ledgerArchive",
    "REST GET /api-gateway/ledgers/{ledgerId}/archive/{archive}",
    "REST GET /api-gateway/mcp/archive/{owner}/{name}/{archive}",
  ];
  for (let i = 0; i < 30; i++)
    expect(
      (await consume({ opId: aliases[i % 4], identity: token, ip: "fixture" }))
        .allowed,
    ).toBe(true);
  for (const opId of aliases)
    expect(
      (await consume({ opId, identity: token, ip: "fixture" })).allowed,
    ).toBe(false);
  expect(counts.size).toBe(2);
});

/**
 * w31-routine/477 — a request may stand for several units (each message of a
 * JSON-RPC batch), and spends them all at once.
 */
describe("charging several units", () => {
  const max = OP_BUDGETS[MCP_HANDSHAKE_OP_ID].max;

  it("adds every unit to each subject's counter in one increment", async () => {
    respond(5);
    respond(5);
    await expect(
      consume({
        opId: MCP_HANDSHAKE_OP_ID,
        identity: token,
        ip: "ip",
        units: 5,
      }),
    ).resolves.toMatchObject({ allowed: true, count: 5 });
    expect(counter).toHaveBeenCalledTimes(2);
    for (const [, , by] of counter.mock.calls) expect(by).toBe(5);
  });

  it("refuses units the budget cannot cover, though one more would fit", async () => {
    respond(max + 1);
    respond(max + 1);
    await expect(
      enforceRateLimit({
        opId: MCP_HANDSHAKE_OP_ID,
        identity: token,
        ip: "ip",
        units: 2,
      }),
    ).rejects.toBeInstanceOf(RateLimitedError);
  });

  it("counts every unit locally, so an outage cannot multiply the budget", async () => {
    counter.mockResolvedValue(undefined);
    const batch = () =>
      consume({
        opId: MCP_HANDSHAKE_OP_ID,
        identity: token,
        ip: "ip",
        units: 100,
      });
    for (let i = 0; i < max / 100; i++) {
      await expect(batch()).resolves.toMatchObject({ allowed: true });
    }
    await expect(batch()).resolves.toMatchObject({ allowed: false });
    await expect(
      consume({ opId: MCP_HANDSHAKE_OP_ID, identity: token, ip: "ip" }),
    ).resolves.toMatchObject({ allowed: false });
  });
});
