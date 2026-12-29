import "reflect-metadata";
import { buildSchema } from "type-graphql";
import { graphql } from "graphql";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import { FavaApiError } from "@/foundation/fava";
import { ApiKeyResolver } from "@/features/apikeys/api/api-key-resolver";
import { ApiKeyService } from "@/features/apikeys/service/api-key-service";
import type {
  ApiKey,
  CreateApiKeyInput,
} from "@/features/apikeys/data/api-key-model";
import { createLedgerPinResolver } from "@/features/ledger/utils/ledger-pin-resolver";
import {
  AuthorizationService,
  SourceBackedRelationshipEvaluator,
} from "@/server/api/authorization";
import type { Identity } from "@/server/api/identity";
import { formatError } from "@/server/graphql/format-error";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import {
  startV1TestServer,
  type V1TestServer,
} from "@/server/rest/__tests__/v1-test-server";

/**
 * w31-routine/444. Minting looked a pinned ledger up through the ledger
 * service's admin client and never asked whether the minter could read it, so
 * another user's private ledger minted where a missing name was refused, and
 * the key list then followed that ledger through every rename. A pin now names
 * only a ledger its minter can read, and the list follows a rename only while
 * the caller can still read the ledger.
 *
 * The PDP is the real one over the real source-backed evaluator, so the
 * decision rests on the same ownership, collaborator and visibility facts
 * production reads; only the ledger service and the user rows are stubbed.
 */
const config = {
  env: "test",
  api: { scopeEnforcement: "enforce" },
} as unknown as AppConfig;

const mallory: Identity = {
  userId: "usr_mallory",
  method: "session",
  scopes: new Set(),
};

interface Ledger {
  id: number;
  private: boolean;
}

interface World {
  /** Every repository the ledger service holds, by `owner/name`. */
  ledgers: Map<string, Ledger>;
  /** Collaborator grants, `owner/name` → username → permission. */
  collaborators: Map<string, Map<string, string>>;
}

const freshWorld = (): World => ({
  ledgers: new Map([
    ["victim/secret", { id: 77, private: true }],
    ["mallory/own", { id: 10, private: true }],
    ["open/public", { id: 20, private: false }],
    ["team/shared", { id: 30, private: true }],
  ]),
  collaborators: new Map([["team/shared", new Map([["mallory", "read"]])]]),
});

const notFound = () => new FavaApiError("Not found", 404);
const ok = <T>(data: T) => ({ data: { success: true, data } });

function fixture(world: World) {
  let clock = 0;
  const checks: string[] = [];
  const rows: ApiKey[] = [];
  const fava = {
    getAdminClient: () => ({
      ledgers: {
        getLedger: async (owner: string, name: string) => {
          const ledger = world.ledgers.get(`${owner}/${name}`);
          if (!ledger) throw notFound();
          return ok(ledger);
        },
      },
      admin: {
        getLedgerByRepoId: async (id: number) => {
          const entry = [...world.ledgers].find(([, l]) => l.id === id);
          if (!entry) throw notFound();
          return ok({ full_name: entry[0] });
        },
      },
    }),
    getApiContext: async () => ({
      favaApiClient: {
        collaborators: {
          getLedgerCollaboratorPermission: async (
            owner: string,
            name: string,
            username: string,
          ) =>
            ok({
              permission:
                world.collaborators.get(`${owner}/${name}`)?.get(username) ??
                "none",
            }),
        },
      },
    }),
  };
  const usernames = ["victim", "mallory", "open", "team"];
  const users = {
    getUserByUsername: async (_db: unknown, username: string) =>
      usernames.includes(username)
        ? { id: `usr_${username}`, ledger_username: username }
        : undefined,
    getById: async (_db: unknown, id: string) =>
      usernames.includes(id.slice("usr_".length))
        ? { id, ledger_username: id.slice("usr_".length) }
        : undefined,
  };
  const evaluator = new SourceBackedRelationshipEvaluator(
    {} as never,
    { user: users } as never,
    {} as never,
    fava as never,
  );
  const authorization = new AuthorizationService(
    {
      check: async (input) => {
        checks.push(`${input.relation} ${input.object}`);
        return evaluator.check(input);
      },
    },
    jest.fn(),
  );
  const service = new ApiKeyService({
    db: {} as never,
    models: {
      apiKey: {
        create: async (_db: unknown, input: CreateApiKeyInput) => {
          const row = {
            ...input,
            createdAt: new Date("2026-12-10T00:00:00Z"),
            updatedAt: new Date("2026-12-10T00:00:00Z"),
          } as ApiKey;
          rows.push(row);
          return row;
        },
        listByUserId: async (_db: unknown, userId: string) =>
          rows.filter((row) => row.userId === userId),
      },
    } as never,
    authorization,
    isPremium: async () => true,
    notifyAccessAdded: jest.fn(),
    // A rename shows only once the resolver's cache lapses; each step of a
    // test moves the clock past it.
    pins: createLedgerPinResolver(fava as never, () => clock),
  });
  return {
    service,
    checks,
    rows,
    later: () => {
      clock += 60_000;
    },
  };
}

let fx: ReturnType<typeof fixture>;
let server: V1TestServer;
let schema: Awaited<ReturnType<typeof buildSchema>>;

beforeAll(async () => {
  schema = await buildSchema({
    resolvers: [ApiKeyResolver],
    container: { get: () => new ApiKeyResolver(fx.service) },
    globalMiddlewares: [graphqlScopeMiddleware("enforce")],
    validate: true,
  });
  server = await startV1TestServer(
    {
      services: {
        get apiKey() {
          return fx.service;
        },
      },
    } as unknown as AppLayers,
    config,
    { apiKeys: true, ledger: false },
  );
  server.setIdentity(mallory);
});

afterAll(async () => server.close());

const context = {
  identity: mallory,
  userId: mallory.userId,
  getCurrentIdentity: () => mallory,
  getCurrentUserId: () => mallory.userId,
};

const mintInput = (ledgerScope: string) => ({
  name: "probe",
  scopes: ["ledger.read"],
  ledgerScope,
});

async function restMint(ledgerScope: string) {
  const response = await fetch(`${server.url}/api-gateway/v1/api-keys`, {
    method: "POST",
    headers: { "content-type": "application/json", connection: "close" },
    body: JSON.stringify(mintInput(ledgerScope)),
  });
  return { status: response.status, body: await response.text() };
}

async function gqlMint(ledgerScope: string) {
  const result = await graphql({
    schema,
    source:
      "mutation($input: CreateApiKeyInputType!){createApiKey(input:$input){key{ledgerScope}}}",
    variableValues: { input: mintInput(ledgerScope) },
    contextValue: context,
  });
  const error = result.errors?.[0];
  return error
    ? { error: JSON.stringify(formatError(error.toJSON(), error)) }
    : { data: result.data };
}

async function restList(): Promise<unknown[]> {
  const response = await fetch(`${server.url}/api-gateway/v1/api-keys`, {
    headers: { connection: "close" },
  });
  expect(response.status).toBe(200);
  const keys = (await response.json()) as { ledgerScope?: string }[];
  return keys.map((key) => key.ledgerScope);
}

async function gqlList(): Promise<unknown[]> {
  const result = await graphql({
    schema,
    source: "{ apiKeys { ledgerScope } }",
    contextValue: context,
  });
  expect(result.errors).toBeUndefined();
  return (result.data?.apiKeys as { ledgerScope?: string }[]).map(
    (key) => key.ledgerScope,
  );
}

describe("minting a key pinned to a ledger (w31-routine/444)", () => {
  it("refuses another user's private ledger byte for byte as a missing one, and mints neither", async () => {
    const attempt = async (world: World) => {
      fx = fixture(world);
      const refusal = {
        rest: await restMint("victim/secret"),
        gql: await gqlMint("victim/secret"),
      };
      expect(fx.rows).toEqual([]);
      return refusal;
    };
    const privateToVictim = await attempt(freshWorld());
    const missing = freshWorld();
    missing.ledgers.delete("victim/secret");
    const absent = await attempt(missing);

    expect(privateToVictim).toEqual(absent);
    expect(absent.rest.status).toBe(404);
    expect(JSON.parse(absent.rest.body).error).toMatchObject({
      code: "NOT_FOUND",
      message: "Ledger not found",
    });
    expect(JSON.parse(absent.gql.error ?? "{}")).toMatchObject({
      message: "Ledger not found",
      extensions: { code: "NOT_FOUND" },
    });
  });

  it.each([
    ["an own", "mallory/own", 10],
    ["a public", "open/public", 20],
    ["a collaborator's", "team/shared", 30],
  ])(
    "still mints for %s ledger, after asking whether the minter can read it",
    async (_kind, ledgerScope, repoId) => {
      fx = fixture(freshWorld());
      const rest = await restMint(ledgerScope);
      expect(rest.status).toBe(200);
      expect(JSON.parse(rest.body).key.ledgerScope).toBe(ledgerScope);
      await expect(gqlMint(ledgerScope)).resolves.toEqual({
        data: { createApiKey: { key: { ledgerScope } } },
      });
      expect(fx.rows.map((row) => row.ledgerScopeRepoId)).toEqual([
        repoId,
        repoId,
      ]);
      expect(
        fx.checks.filter(
          (check) => check === `can_read_contents ledger:${ledgerScope}`,
        ),
      ).toHaveLength(2);
    },
  );
});

describe("listing a pinned key after its ledger is renamed (w31-routine/444)", () => {
  it("follows the rename while its owner can read the ledger, and stops once they cannot", async () => {
    const world = freshWorld();
    fx = fixture(world);
    expect((await restMint("team/shared")).status).toBe(200);

    const shared = world.ledgers.get("team/shared")!;
    world.ledgers.delete("team/shared");
    world.ledgers.set("team/renamed", shared);
    world.collaborators.set(
      "team/renamed",
      world.collaborators.get("team/shared")!,
    );
    fx.later();
    await expect(restList()).resolves.toEqual(["team/renamed"]);
    await expect(gqlList()).resolves.toEqual(["team/renamed"]);

    world.collaborators.delete("team/renamed");
    world.ledgers.delete("team/renamed");
    world.ledgers.set("team/renamed-again", shared);
    fx.later();
    await expect(restList()).resolves.toEqual(["team/shared"]);
    await expect(gqlList()).resolves.toEqual(["team/shared"]);
  });

  it("never follows a key minted before the fix into another user's renamed private ledger", async () => {
    const world = freshWorld();
    fx = fixture(world);
    fx.rows.push({
      id: "akey_legacy",
      userId: mallory.userId,
      name: "minted before w31-routine/444",
      keyDigest: "digest",
      keyPrefix: "bcio_legacy",
      scopes: ["ledger.read"],
      ledgerScope: "victim/secret",
      ledgerScopeRepoId: 77,
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-01T00:00:00Z"),
    });
    const secret = world.ledgers.get("victim/secret")!;
    world.ledgers.delete("victim/secret");
    world.ledgers.set("victim/renamed-private", secret);
    fx.later();

    await expect(restList()).resolves.toEqual(["victim/secret"]);
    await expect(gqlList()).resolves.toEqual(["victim/secret"]);
  });
});
