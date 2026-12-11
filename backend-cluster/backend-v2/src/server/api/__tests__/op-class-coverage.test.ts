import { getMetadataStorage } from "type-graphql";
import {
  DIRECT_ONLY_ACTIONS,
  VERB_TABLE,
  classifiedOpIds,
  type VerbEntry,
} from "../op-class";
import { ALWAYS_PUBLIC_OP_IDS } from "../always-public";
import {
  NESTED_FIELD_TWINS,
  UNCHARGED_FIELD_RESOLVERS,
} from "../nested-field-twins";
import {
  AUTHORIZATION_ACTIONS,
  type AuthorizationAction,
} from "../authorization";
import { assembleTestApi } from "./api-surface";
import {
  allowAnonymousMiddleware,
  authenticatedMiddleware,
} from "@/server/graphql/authenticated";

/**
 * ADR 0006 D9, test 2 — the op-class table matches what the process serves, in
 * both directions.
 *
 * This is the mechanism that keeps the fail-closed default from ever firing in
 * production. An unclassified op is treated as `write` at runtime, which is the
 * safe answer but the wrong one; the point is that it never gets that far,
 * because shipping an op nobody classified turns CI red first. The reverse
 * direction matters just as much: a stale row keeps its class alive for an op
 * that no longer exists, which is how a table stops describing anything.
 */

interface CoverageDrift {
  readonly unclassified: string[];
  readonly stale: string[];
}

export function findCoverageDrift(
  liveOps: readonly string[],
  tableOps: readonly string[],
  excused: ReadonlySet<string>,
): CoverageDrift {
  const table = new Set(tableOps);
  const live = new Set(liveOps);
  return {
    unclassified: liveOps.filter((op) => !table.has(op) && !excused.has(op)),
    stale: tableOps.filter((op) => !live.has(op)),
  };
}

/**
 * w31-routine/m1 — the op table binds root operations only, so a GraphQL field
 * resolver nested under a root query's result has no op id, and the zero-gap
 * parity gate cannot see it. `Ledger.favaOptions`, `Ledger.bcioOptions` and
 * `PlaidItemType.lastSync` were GraphQL-only for that reason. Every field
 * resolver now names the root twin REST and MCP bind to, or an exemption with
 * its reason. (`lastSync` left this list: the service row every surface
 * returns carries it, so there is no GraphQL-only producer to pair.) The
 * twins live in `nested-field-twins.ts` because the rate limiter charges each
 * nested resolution as its twin (w31-routine/475).
 *
 * These are the nested reads with no root twin on purpose, with why.
 */
const NESTED_FIELD_EXEMPT: Readonly<Record<string, string | undefined>> = {
  // REST and MCP carry the caller's star state on the ledger metadata row
  // instead (`getLedgerMetadata`, w23-routine/009).
  "Ledger.isStarred":
    DIRECT_ONLY_ACTIONS[AUTHORIZATION_ACTIONS.LEDGER_SOCIAL_STAR_STATUS_READ],
};

interface GraphqlField {
  /** `Parent.field` or `Query.field`. */
  readonly name: string;
  /** The GraphQL type it returns, e.g. `FavaOptions` or `[Ledger]`. */
  readonly type: string;
}

/**
 * Field resolvers with no REST and MCP twin, each named with what is wrong.
 * Pure, so the guard can be shown failing below.
 */
export function findUnpairedFieldResolvers(
  fieldResolvers: readonly GraphqlField[],
  rootQueries: readonly GraphqlField[],
  twins: Readonly<Record<string, string>>,
  exempt: Readonly<Record<string, string | undefined>>,
  table: readonly VerbEntry[],
): string[] {
  const roots = new Map(rootQueries.map((q) => [q.name, q.type]));
  const live = new Set(fieldResolvers.map((f) => f.name));
  const problems: string[] = [];
  for (const field of fieldResolvers) {
    const twin = twins[field.name];
    if (twin === undefined) {
      if (field.name in exempt) {
        if ((exempt[field.name]?.trim().length ?? 0) < 40)
          problems.push(`${field.name}: exempt without a written reason`);
      } else {
        problems.push(
          `${field.name}: a GraphQL field resolver with no root twin bound in the op table and no exemption`,
        );
      }
      continue;
    }
    const rootType = roots.get(twin);
    if (rootType === undefined) {
      problems.push(`${field.name}: its twin ${twin} is not a live root query`);
      continue;
    }
    if (rootType !== field.type)
      problems.push(
        `${field.name}: returns ${field.type} but its twin ${twin} returns ${rootType}`,
      );
    const row = table.find((entry) => entry.gql === twin);
    if (!row) {
      problems.push(`${field.name}: its twin ${twin} has no op-table row`);
      continue;
    }
    if (!row.rest)
      problems.push(`${field.name}: its twin ${twin} binds no REST route`);
    if (!row.mcp && !row.mcpResource)
      problems.push(
        `${field.name}: its twin ${twin} binds no MCP tool or resource`,
      );
  }
  for (const name of [...Object.keys(twins), ...Object.keys(exempt)])
    if (!live.has(name))
      problems.push(`${name}: mapped, but no longer a field resolver`);
  return problems;
}

/**
 * w31-routine/475 — field resolvers the rate limiter does not charge, each
 * named with what is wrong. A field resolver runs code on every resolution,
 * once per alias and once per listed parent, so one document can repeat it
 * as often as the body limit allows. The limiter charges every one in the
 * twin map as its twin; any other must say why it may be free. Pure, so the
 * guard can be shown failing below.
 */
export function findUnchargedFieldResolvers(
  fieldResolvers: readonly string[],
  twins: Readonly<Record<string, string>>,
  uncharged: Readonly<Record<string, string | undefined>>,
): string[] {
  const live = new Set(fieldResolvers);
  const problems: string[] = [];
  for (const name of fieldResolvers) {
    if (name in twins) continue;
    if (!(name in uncharged))
      problems.push(
        `${name}: a GraphQL field resolver the rate limiter charges nothing, with no root twin to charge and no written reason`,
      );
    else if ((uncharged[name]?.trim().length ?? 0) < 40)
      problems.push(`${name}: uncharged without a written reason`);
  }
  for (const name of Object.keys(uncharged)) {
    if (name in twins)
      problems.push(`${name}: listed as uncharged, but its twin charges it`);
    if (!live.has(name))
      problems.push(
        `${name}: listed as uncharged, but no longer a field resolver`,
      );
  }
  return problems;
}

/** The GraphQL name of what a resolver returns, from type-graphql metadata. */
function graphqlTypeName(
  getType: (() => unknown) | undefined,
  array: boolean | undefined,
): string {
  const type = getType?.() as { name?: string } | undefined;
  const name = type?.name ?? String(type);
  return array ? `[${name}]` : name;
}

/** `Parent.field` for a type-graphql field resolver. */
function fieldResolverName(resolver: {
  getObjectType?: () => unknown;
  schemaName: string;
}): string {
  const target = resolver.getObjectType?.();
  const parent =
    getMetadataStorage().objectTypes.find((type) => type.target === target)
      ?.name ?? String((target as { name?: string } | undefined)?.name);
  return `${parent}.${resolver.schemaName}`;
}

describe("op-class coverage", () => {
  let liveOps: string[];
  let graphqlOps: readonly string[];
  let mcpOps: readonly string[];

  beforeAll(async () => {
    const api = await assembleTestApi();
    graphqlOps = api.graphqlOps;
    mcpOps = api.mcpOps;
    liveOps = [
      ...api.restMounts.map((mount) => mount.opId),
      ...graphqlOps,
      ...mcpOps,
    ];
  });

  it("classifies every live op", () => {
    // A REST mount outside the gate answers to the always-public census
    // instead; between them the two lists account for every op with no third
    // place to hide.
    const { unclassified } = findCoverageDrift(
      liveOps,
      classifiedOpIds(),
      ALWAYS_PUBLIC_OP_IDS,
    );
    expect(unclassified).toEqual([]);
  });

  it("has no table entry for an op that is no longer live", () => {
    const { stale } = findCoverageDrift(
      liveOps,
      classifiedOpIds(),
      ALWAYS_PUBLIC_OP_IDS,
    );
    expect(stale).toEqual([]);
  });

  it("covers the whole GraphQL schema", () => {
    // The counts are asserted, not just membership, because a schema that
    // silently shrank would leave this test green on a table full of stale
    // rows the reverse check would then have to catch alone.
    // 78 since w3-routine/m44 added `introspectToken`, the GraphQL twin of the RFC 7662
    // introspection endpoint (ADR 0017); 79 since w2/m32 added
    // `getLedgerManagedPrices` (ADR 015 managed price status); 80 since w6/m3
    // added `getLedgerOptions`, the root twin of the nested `Ledger.options`
    // that REST `/options` and the `ledgerOptions` resource bind to; 81 since
    // w1/m39 added `previewPlanChange` (PRFAQ005), browser-session billing;
    // 82 since w3-routine/m53 added `previewLedgerSetup` (ADR026 setup preview);
    // 83 since w22/m6:t001 added `getLedgerHoldings`, the holdings report;
    // 84 since w22/m6:t002 added `getLedgerRegister`, the register report;
    // 85 since w22/m6:t003 added `getLedgerCapitalGains`, the gains report;
    // 86 since w7/m3:t001 added `storeBillingIdentity` (ADR 001 D13);
    // 87 since `deploymentInfo`, the sign-in and sign-up pages' anonymous probe
    // of a self-hosted deployment (a sign-up ceremony: no REST or MCP twin);
    // 88 since `oidcLinked`, the Settings check for a linked OIDC sign-in;
    // 90 since w31-routine/m1 added `getLedgerFavaOptions` and `getLedgerBcioOptions`,
    // the root twins of the nested `Ledger.favaOptions` and
    // `Ledger.bcioOptions` that REST and the resources bind to; 91 since
    // w3-routine/m70 added `getUserRepositories`, a profile's ledgers paged,
    // searched and sorted on the server; 92 since w7/m10 added
    // `getLedgerSize`, a ledger's size against its owner's size limit.
    expect(graphqlOps.filter((op) => op.startsWith("GQL Query.")).length).toBe(
      92,
    );
    // 63 since w2/m28:t005 added `appendLedgerText`, the Beancount-text
    // dialect of `bulkEntries`, on all three surfaces; 64 since w2/m32 added
    // `refreshLedgerManagedPrices`; 65 since w1/m39 added `changePlan`
    // (PRFAQ005), browser-session billing; 66 since w1/m40 added
    // `cancelScheduledPlanChange`, its undo; 68 since w4/m31 added the
    // recovery request and email-code password sign-in ceremonies; 69 since
    // w23-routine/m42 added `revertLedgerCommit`, the undo of one commit; 70 since
    // w1/m43 added `renameLedgerAccount` on all three surfaces; 71 since
    // w1/m45 added `moveLedgerEntrySources`; 73 since `createOidcLinkUrl`
    // and `unlinkOidc`, the Settings link and unlink for OIDC sign-in; 74
    // since w7/m3:t002 added `confirmStorePurchase` (ADR 001 D13).
    expect(
      graphqlOps.filter((op) => op.startsWith("GQL Mutation.")).length,
    ).toBe(74);
  });

  it("gives every GraphQL root field exactly one explicit access mode", () => {
    const metadata = getMetadataStorage();
    const missing: string[] = [];
    const conflicting: string[] = [];
    const legacyAuthorized: string[] = [];

    for (const [parent, resolvers] of [
      ["Query", metadata.queries],
      ["Mutation", metadata.mutations],
    ] as const) {
      for (const resolver of resolvers) {
        const op = `${parent}.${resolver.schemaName}`;
        const middlewares = metadata.middlewares
          .filter(
            (entry) =>
              entry.target === resolver.target &&
              entry.fieldName === resolver.methodName,
          )
          .flatMap((entry) => entry.middlewares);
        const authenticated = middlewares.includes(authenticatedMiddleware);
        const anonymous = middlewares.includes(allowAnonymousMiddleware);

        if (!authenticated && !anonymous) missing.push(op);
        if (authenticated && anonymous) conflicting.push(op);
        if (resolver.roles !== undefined) legacyAuthorized.push(op);
      }
    }

    expect({ missing, conflicting, legacyAuthorized }).toEqual({
      missing: [],
      conflicting: [],
      legacyAuthorized: [],
    });
  });

  it("pairs every GraphQL field resolver with a REST and MCP twin, or a written exemption", () => {
    const metadata = getMetadataStorage();
    const fieldResolvers = metadata.fieldResolvers.map((resolver) => ({
      name: fieldResolverName(resolver),
      type: graphqlTypeName(resolver.getType, resolver.typeOptions?.array),
    }));
    const rootQueries = metadata.queries.map((query) => ({
      name: `Query.${query.schemaName}`,
      type: graphqlTypeName(
        query.getReturnType,
        query.returnTypeOptions?.array,
      ),
    }));

    expect(
      findUnpairedFieldResolvers(
        fieldResolvers,
        rootQueries,
        NESTED_FIELD_TWINS,
        NESTED_FIELD_EXEMPT,
        VERB_TABLE,
      ),
    ).toEqual([]);
    expect(Object.keys(NESTED_FIELD_EXEMPT)).toEqual(["Ledger.isStarred"]);
    // Asserted after the pairing, so a new resolver fails above by name first.
    expect(fieldResolvers.map((field) => field.name).sort()).toEqual([
      "Ledger.attributes",
      "Ledger.bcioOptions",
      "Ledger.favaOptions",
      "Ledger.isStarred",
      "Ledger.options",
    ]);
  });

  it("charges every GraphQL field resolver as its root twin, or names why it is free", () => {
    // `nested-field-rate-limit.test.ts` shows the limiter charging each twin
    // through real GraphQL execution; this keeps a new resolver from joining
    // the schema outside both lists.
    expect(
      findUnchargedFieldResolvers(
        getMetadataStorage().fieldResolvers.map(fieldResolverName),
        NESTED_FIELD_TWINS,
        UNCHARGED_FIELD_RESOLVERS,
      ),
    ).toEqual([]);
    expect(Object.keys(UNCHARGED_FIELD_RESOLVERS)).toEqual([
      "Ledger.isStarred",
    ]);
  });

  it("does not encode PDP credential reachability as an operational class", () => {
    const misleading = VERB_TABLE.filter(
      (entry) =>
        entry.authorizationAction &&
        (entry.class === "session-only" || entry.class === "public"),
    ).map((entry) => entry.verb);

    expect(misleading).toEqual([]);
  });

  it("partitions every verb between one PDP action and one explicit non-PDP reason", () => {
    const invalid = VERB_TABLE.filter((entry) => {
      const hasAction = entry.authorizationAction !== undefined;
      const hasReason = Boolean(entry.nonPdpReason?.trim());
      return hasAction === hasReason;
    }).map((entry) => entry.verb);
    const protectedWithoutPdp = VERB_TABLE.filter(
      (entry) =>
        !entry.authorizationAction &&
        entry.class !== "public" &&
        entry.class !== "session-only",
    ).map((entry) => entry.verb);
    const vagueReasons = VERB_TABLE.filter(
      (entry) =>
        entry.nonPdpReason !== undefined &&
        entry.nonPdpReason.trim().length < 40,
    ).map((entry) => entry.verb);

    expect({ invalid, protectedWithoutPdp, vagueReasons }).toEqual({
      invalid: [],
      protectedWithoutPdp: [],
      vagueReasons: [],
    });
  });

  it("accounts for every canonical action through an alias or a direct-call reason", () => {
    const aliased = new Set(
      VERB_TABLE.flatMap((entry) =>
        entry.authorizationAction ? [entry.authorizationAction] : [],
      ),
    );
    const direct = new Set(
      Object.entries(DIRECT_ONLY_ACTIONS)
        .filter(([, reason]) => Boolean(reason?.trim()))
        .map(([action]) => action as AuthorizationAction),
    );
    const duplicated = [...direct].filter((action) => aliased.has(action));
    const missing = Object.values(AUTHORIZATION_ACTIONS).filter(
      (action) => !aliased.has(action) && !direct.has(action),
    );
    const unknown = [...direct].filter(
      (action) => !Object.values(AUTHORIZATION_ACTIONS).includes(action),
    );

    expect({ missing, duplicated, unknown }).toEqual({
      missing: [],
      duplicated: [],
      unknown: [],
    });
  });

  it("covers every MCP tool, and budgets tools separately from resources", () => {
    // Four ledger tools, three key-management tools (w1/m22), and the two bank
    // tools w3-routine/m8 added. Two rather than one because the op-class registry
    // refuses a tool spanning `write` and `admin` — a credential that may
    // import transactions must not thereby be able to sever the connection.
    //
    // The count is asserted because tool count is the dominant cost in an
    // agent's tool selection: growing it should be a decision, not a drift.
    const tools = mcpOps.filter((op) => !op.startsWith("MCP resource:"));
    // Typed BQL is a separate program-execution tool to preserve the existing
    // text tool contract while exposing queryShell without a URI query program.
    // insertReceiptTransaction closed w1/m10's last write-verb gap: a receipt
    // write cannot ride editLedgerFiles because promotion into receipt storage
    // and the entry write are one composite decision.
    // w2/m27 adds the four discovery reads (listLedgers, checkLedger,
    // getLedgerContext, getEntryContext) as tools under the ADR 0008 D2
    // exception: agent runs showed they precede everything else and clients
    // do not surface the resource twins. It also folds the three key tools
    // into manageApiKeys and drops the legacy compat tool from MCP, for a
    // net of 25.
    // w2/m28 adds the 26th, appendLedgerText: agents write Beancount, and the
    // alternative they actually used was string surgery through
    // editLedgerFiles, which is how entries landed out of date order. A write
    // verb has to be a tool — a resource cannot take an action — and this one
    // earns its selection slot by replacing a worse use of an existing slot.
    // w2/m32 adds the 27th, refreshManagedPrices: the one action on managed
    // price feeds (ADR 015 §5). Its status read stays a resource.
    // w1/m33 adds the 28th, listBankConnections, under ADR 019 D7: a host
    // that consumes only tools (ChatGPT, Copilot's cloud agent) cannot read
    // the `banks` resource, so without it no tool output carries the ids
    // manageBankConnection and manageBankImport require. The 29th,
    // listStagedBankTransactions, does the same for the staged transaction
    // ids `manageBankImport` submit and discard take: `sync` returns counts.
    // The 30th, listPublicKeys, lists the keyId managePublicKeys delete needs.
    // w1/m36 withdrew manageApiKeys, listPublicKeys, managePublicKeys, and
    // deleteAccount by directory policy (ADR 019, 2026-10-09 amendment),
    // leaving 26. w6/008 adds the 27th, listLedgerEntries, under ADR 019 D7:
    // getEntryContext and editEntrySource take an existing entry's hash, and
    // without it no tool output carried one — BQL's `id` is a directive index.
    // w1/m38 splits the grouped tools into one tool per operation (ADR 019,
    // 2026-10-18): the two bank tools become eight, and ledger lifecycle,
    // collaborators, and pull requests become three each, and the two editing
    // tools become three each, so 43 here. w3-routine/m53 adds the 44th,
    // previewLedgerSetup, the read-only twin of createLedger's setup input.
    // w23-routine/m42 adds the 45th, revertCommit, the undo of one commit.
    // w1/m43 adds the 46th, renameAccount; w1/m45 the 47th, moveEntrySources.
    expect(tools).toHaveLength(47);

    // Resources are counted apart on purpose. They do not compete for tool
    // selection (ADR 0008 D2), which is the entire reason 50 in-scope reads can
    // reach MCP at all — so they must not be held to the tool budget, and a
    // single number covering both would quietly do exactly that.
    // Ten vocabulary reads (w3-routine/m6), sixteen analysis reads (w3-routine/m7 + postings
    // counts + w22/m6 holdings, register, and gains), seven bank reads (w3-routine/m8), and the file template m5 proved the
    // shape with. This number is expected to climb as
    // the read surface ports; the tool count above is not.
    // w2/m27 drops the three legacy compat resources from MCP (compat-only
    // exemption, REST twins kept). w2/m32 adds `ledgerManagedPrices`.
    // Account-wide OAuth feed access adds `getFeed`. w1/m36 withdraws
    // `publicKeys`, `publicKey`, `allTierQuotas`, and `aiCfoUsage` by
    // directory policy. w6/m3 adds `ledgerOptions`, the effective core
    // options GraphQL already served. w22/m6:t001 adds `ledgerHoldings`,
    // w22/m6:t002 adds `ledgerRegister`, w22/m6:t003 adds `ledgerCapitalGains`.
    // w31-routine/m1 adds `ledgerFavaOptions` and `ledgerBcioOptions`, the Fava and
    // beancount.io options GraphQL already served. w3-routine/m70 adds
    // `userRepositories`, a profile's ledgers one page at a time. w7/m10 adds
    // `ledgerSize`, a ledger's size against its owner's size limit.
    const resources = mcpOps.filter((op) => op.startsWith("MCP resource:"));
    expect(resources).toHaveLength(70);
  });
});

describe("findCoverageDrift", () => {
  // The guard, shown failing. A drift check that has quietly stopped checking
  // looks exactly like a codebase with no drift.
  it("reports a live op nobody classified", () => {
    const drift = findCoverageDrift(
      ["REST GET /api-gateway/v1/new-thing", "GQL Query.known"],
      ["GQL Query.known"],
      new Set(),
    );
    expect(drift.unclassified).toEqual(["REST GET /api-gateway/v1/new-thing"]);
    expect(drift.stale).toEqual([]);
  });

  it("reports a table row whose op is gone", () => {
    const drift = findCoverageDrift(
      ["GQL Query.known"],
      ["GQL Query.known", "GQL Query.removed"],
      new Set(),
    );
    expect(drift.stale).toEqual(["GQL Query.removed"]);
    expect(drift.unclassified).toEqual([]);
  });

  it("accepts a live op excused by the always-public census", () => {
    const drift = findCoverageDrift(
      ["REST GET /healthz"],
      [],
      new Set(["REST GET /healthz"]),
    );
    expect(drift).toEqual({ unclassified: [], stale: [] });
  });
});

describe("findUnpairedFieldResolvers", () => {
  // The guard, shown failing, as findCoverageDrift is above.
  const roots = [
    { name: "Query.getThing", type: "Thing" },
    { name: "Query.getOther", type: "Other" },
  ];
  const row = (gql: string, extra: Partial<VerbEntry> = {}): VerbEntry =>
    ({
      verb: gql,
      class: "read",
      gql,
      rest: `GET /api-gateway/v1/${gql}`,
      mcpResource: gql,
      ...extra,
    }) as VerbEntry;

  it("names a field resolver that has neither a twin nor an exemption", () => {
    expect(
      findUnpairedFieldResolvers(
        [{ name: "Ledger.newThing", type: "Thing" }],
        roots,
        {},
        {},
        [],
      ),
    ).toEqual([
      "Ledger.newThing: a GraphQL field resolver with no root twin bound in the op table and no exemption",
    ]);
  });

  it("names a twin that is gone, or that REST or MCP no longer binds", () => {
    const field = { name: "Ledger.thing", type: "Thing" };
    const twins = { "Ledger.thing": "Query.getThing" };
    expect(
      findUnpairedFieldResolvers([field], [], twins, {}, [
        row("Query.getThing"),
      ]),
    ).toEqual([
      "Ledger.thing: its twin Query.getThing is not a live root query",
    ]);
    expect(
      findUnpairedFieldResolvers([field], roots, twins, {}, [
        row("Query.getThing", { rest: undefined, mcpResource: undefined }),
      ]),
    ).toEqual([
      "Ledger.thing: its twin Query.getThing binds no REST route",
      "Ledger.thing: its twin Query.getThing binds no MCP tool or resource",
    ]);
    expect(findUnpairedFieldResolvers([field], roots, twins, {}, [])).toEqual([
      "Ledger.thing: its twin Query.getThing has no op-table row",
    ]);
  });

  it("refuses a twin that returns something else", () => {
    expect(
      findUnpairedFieldResolvers(
        [{ name: "Ledger.thing", type: "Thing" }],
        roots,
        { "Ledger.thing": "Query.getOther" },
        {},
        [row("Query.getOther")],
      ),
    ).toEqual([
      "Ledger.thing: returns Thing but its twin Query.getOther returns Other",
    ]);
  });

  it("refuses an exemption without a reason, and a mapping left behind", () => {
    expect(
      findUnpairedFieldResolvers(
        [{ name: "Ledger.flag", type: "Boolean" }],
        roots,
        { "Ledger.gone": "Query.getThing" },
        { "Ledger.flag": "later" },
        [],
      ),
    ).toEqual([
      "Ledger.flag: exempt without a written reason",
      "Ledger.gone: mapped, but no longer a field resolver",
    ]);
  });
});

describe("findUnchargedFieldResolvers", () => {
  const twins = { "Ledger.thing": "Query.getThing" };
  const reason = "One in-memory lookup on the parent row, with no I/O at all.";

  it("passes a twin, which the limiter charges, and a free field with its reason", () => {
    expect(
      findUnchargedFieldResolvers(["Ledger.thing", "Ledger.flag"], twins, {
        "Ledger.flag": reason,
      }),
    ).toEqual([]);
  });

  it("names a new field resolver that nothing charges", () => {
    expect(
      findUnchargedFieldResolvers(
        ["Ledger.thing", "Ledger.newRead"],
        twins,
        {},
      ),
    ).toEqual([
      "Ledger.newRead: a GraphQL field resolver the rate limiter charges nothing, with no root twin to charge and no written reason",
    ]);
  });

  it("refuses a free field without a reason, a contradiction, and a stale entry", () => {
    expect(
      findUnchargedFieldResolvers(["Ledger.thing", "Ledger.flag"], twins, {
        "Ledger.flag": "cheap",
        "Ledger.thing": reason,
        "Ledger.gone": reason,
      }),
    ).toEqual([
      "Ledger.flag: uncharged without a written reason",
      "Ledger.thing: listed as uncharged, but its twin charges it",
      "Ledger.gone: listed as uncharged, but no longer a field resolver",
    ]);
  });
});
