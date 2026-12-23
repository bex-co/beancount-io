import "reflect-metadata";
import { SubscriptionService } from "@/features/stripe/service/subscription-service";
import { SubscriptionResolver } from "@/features/stripe/api/subscription-resolver";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { graphql } from "graphql";
import { buildSchema } from "type-graphql";
import { HealthResolver } from "../health-resolver";
import { LedgerLegacyQueryResolver } from "@/features/ledger/api/resolvers/ledger-legacy-resolver.query";
import { assembleMcpRegistry } from "@/server/api/composition-root";
import { graphqlScopeMiddleware } from "@/server/graphql/scope-middleware";
import { startV1TestServer } from "@/server/rest/__tests__/v1-test-server";
import { generateV1OpenAPIDocument } from "@/server/rest/openapi-registry";
import { config as appConfig, type AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import type { McpRequestContext } from "@/features/ai-agent/api/mcp-context";

const config = { api: { scopeEnforcement: "enforce" } } as AppConfig;
const identity = {
  userId: "usr_alice",
  method: "oauth" as const,
  scopes: new Set<string>(),
  ledgerScope: "ada/personal",
};

/**
 * MCP serves the three flags docs/mcp.md lists. The store purchase switches
 * stay on REST and GraphQL for the apps: whether an app may sell a plan stays
 * off MCP by directory policy (ADR 019, 2026-10-09; w31-routine/649).
 */
const MCP_FLAGS = ["emailDelivery", "selfHost", "spendingReportSubscription"];
const onMcp = ({
  appStorePurchase: _appStorePurchase,
  googlePlayPurchase: _googlePlayPurchase,
  ...flags
}: Record<string, boolean>) => flags;

describe("public configuration across real adapters", () => {
  let rest: Awaited<ReturnType<typeof startV1TestServer>>;
  let schema: Awaited<ReturnType<typeof buildSchema>>;
  let mcp: ReturnType<typeof assembleMcpRegistry>;
  let client: Client;
  beforeAll(async () => {
    const unexpectedDependency = new Proxy(
      {},
      {
        get: () => {
          throw new Error(
            "Public configuration must not access billing dependencies",
          );
        },
      },
    );
    const subscriptions = new SubscriptionService(
      unexpectedDependency as never,
      unexpectedDependency as never,
      unexpectedDependency as never,
      unexpectedDependency as never,
    );
    const subscriptionResolver = new SubscriptionResolver(subscriptions);
    rest = await startV1TestServer(
      { services: { subscriptions } } as unknown as AppLayers,
      config,
    );
    const health = new HealthResolver();
    const legacy = new LedgerLegacyQueryResolver(
      {} as never,
      {} as never,
      {} as never,
    );
    schema = await buildSchema({
      resolvers: [
        HealthResolver,
        LedgerLegacyQueryResolver,
        SubscriptionResolver,
      ],
      container: {
        get: (ctor) =>
          ctor === HealthResolver
            ? health
            : ctor === SubscriptionResolver
              ? subscriptionResolver
              : legacy,
      },
      globalMiddlewares: [graphqlScopeMiddleware("enforce")],
      validate: true,
    });
    mcp = assembleMcpRegistry(
      {
        identity,
        subscriptionService: subscriptions,
      } as unknown as McpRequestContext,
      config,
    );
    client = new Client({ name: "configuration-parity", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([client.connect(a), mcp.connect(b)]);
  });
  afterAll(async () => {
    await client.close();
    await mcp.close();
    await rest.close();
  });

  it.each([undefined, identity])(
    "allows public reads independent of scopes and ledger pins: %j",
    async (caller) => {
      rest.setIdentity(caller);
      const health = await fetch(`${rest.url}/api-gateway/v1/health`);
      expect(health.status).toBe(200);
      expect(await health.json()).toBe("OK");
      const flags = await fetch(
        `${rest.url}/api-gateway/v1/feature-flags?userId=someone`,
      );
      expect(flags.status).toBe(200);
      expect(await flags.json()).toEqual({
        spendingReportSubscription: false,
        emailDelivery: false,
        selfHost: false,
        appStorePurchase: false,
        googlePlayPurchase: false,
      });
      const g = await graphql({
        schema,
        source: '{health featureFlags(userId:"someone")}',
        contextValue: { identity: caller },
      });
      expect(g.errors).toBeUndefined();
      expect(g.data).toEqual({
        health: "OK",
        featureFlags: {
          spendingReportSubscription: false,
          emailDelivery: false,
          selfHost: false,
          appStorePurchase: false,
          googlePlayPurchase: false,
        },
      });
      for (const [uri, expected] of [
        ["health", "OK"],
        [
          "feature-flags?userId=someone",
          {
            spendingReportSubscription: false,
            emailDelivery: false,
            selfHost: false,
          },
        ],
      ] as const) {
        const r = await client.readResource({
          uri: `beancount://configuration/${uri}`,
        });
        const content = r.contents[0];
        expect("text" in content && JSON.parse(content.text)).toEqual(expected);
      }
    },
  );

  it("reads feature flags without the ignored userId on every surface", async () => {
    rest.setIdentity(undefined);
    const flags = await fetch(`${rest.url}/api-gateway/v1/feature-flags`);
    expect(flags.status).toBe(200);
    expect(await flags.json()).toEqual({
      spendingReportSubscription: false,
      emailDelivery: false,
      selfHost: false,
      appStorePurchase: false,
      googlePlayPurchase: false,
    });
    const r = await client.readResource({
      uri: "beancount://configuration/feature-flags",
    });
    const content = r.contents[0];
    expect("text" in content && JSON.parse(content.text)).toEqual({
      spendingReportSubscription: false,
      emailDelivery: false,
      selfHost: false,
    });
    const g = await graphql({
      schema,
      source: "{featureFlags}",
      contextValue: { identity: undefined },
    });
    expect(g.errors).toBeUndefined();
    expect(g.data).toEqual({
      featureFlags: {
        spendingReportSubscription: false,
        emailDelivery: false,
        selfHost: false,
        appStorePurchase: false,
        googlePlayPurchase: false,
      },
    });
  });

  it("reports a configured mail provider on every surface", async () => {
    // The adapters read the deployment's own config; flip it to a production
    // server with a key and every surface must say mail can be delivered.
    const saved = { env: appConfig.env, apiKey: appConfig.sendGrid.apiKey };
    appConfig.env = "production";
    appConfig.sendGrid.apiKey = "SG.test-key";
    try {
      rest.setIdentity(undefined);
      const flags = await fetch(`${rest.url}/api-gateway/v1/feature-flags`);
      const r = await client.readResource({
        uri: "beancount://configuration/feature-flags",
      });
      const content = r.contents[0];
      const g = await graphql({
        schema,
        source: "{featureFlags}",
        contextValue: { identity: undefined },
      });
      const expected = {
        spendingReportSubscription: false,
        emailDelivery: true,
        selfHost: false,
        appStorePurchase: false,
        googlePlayPurchase: false,
      };
      expect(await flags.json()).toEqual(expected);
      expect("text" in content && JSON.parse(content.text)).toEqual(
        onMcp(expected),
      );
      expect(g.data).toEqual({ featureFlags: expected });
    } finally {
      appConfig.env = saved.env;
      appConfig.sendGrid.apiKey = saved.apiKey;
    }
  });

  it("reports a self-hosted stack on every surface", async () => {
    // `bea cloud git setup` reads this over REST to decide whether to sign Git
    // in over HTTPS; the three surfaces must give it the same answer.
    const saved = appConfig.selfHost;
    appConfig.selfHost = true;
    try {
      rest.setIdentity(undefined);
      const flags = await fetch(`${rest.url}/api-gateway/v1/feature-flags`);
      const r = await client.readResource({
        uri: "beancount://configuration/feature-flags",
      });
      const content = r.contents[0];
      const g = await graphql({
        schema,
        source: "{featureFlags}",
        contextValue: { identity: undefined },
      });
      const expected = {
        spendingReportSubscription: false,
        emailDelivery: false,
        selfHost: true,
        appStorePurchase: false,
        googlePlayPurchase: false,
      };
      expect(await flags.json()).toEqual(expected);
      expect("text" in content && JSON.parse(content.text)).toEqual(
        onMcp(expected),
      );
      expect(g.data).toEqual({ featureFlags: expected });
    } finally {
      appConfig.selfHost = saved;
    }
  });

  it("reports each store's purchase switch on REST and GraphQL only", async () => {
    // The apps hide new purchases when their store's switch is off (ADR 001
    // D14), so REST and GraphQL must give the same answer; MCP serves neither
    // switch (ADR 019, 2026-10-09; w31-routine/649).
    const saved = { ...appConfig.storePurchase };
    appConfig.storePurchase = { appStore: true, googlePlay: false };
    try {
      rest.setIdentity(undefined);
      const flags = await fetch(`${rest.url}/api-gateway/v1/feature-flags`);
      const r = await client.readResource({
        uri: "beancount://configuration/feature-flags",
      });
      const content = r.contents[0];
      const g = await graphql({
        schema,
        source: "{featureFlags}",
        contextValue: { identity: undefined },
      });
      const expected = {
        spendingReportSubscription: false,
        emailDelivery: false,
        selfHost: false,
        appStorePurchase: true,
        googlePlayPurchase: false,
      };
      expect(await flags.json()).toEqual(expected);
      expect(g.data).toEqual({ featureFlags: expected });
      const served = "text" in content && JSON.parse(content.text);
      expect(Object.keys(served).sort()).toEqual(MCP_FLAGS);
      expect(served).toEqual(onMcp(expected));
    } finally {
      appConfig.storePurchase = saved;
    }
  });

  it("keeps protected routes enforced", async () => {
    rest.setIdentity(undefined);
    expect((await fetch(`${rest.url}/api-gateway/v1/ledgers`)).status).toBe(
      401,
    );
    const doc = generateV1OpenAPIDocument();
    expect(doc.paths["/api-gateway/v1/health"].get?.security).toContainEqual(
      {},
    );
    expect(
      doc.paths["/api-gateway/v1/ledgers"].get?.security,
    ).not.toContainEqual({});
  });
  it("preserves public tier limits, ordering, and unlimited sentinels", async () => {
    rest.setIdentity(undefined);
    const response = await fetch(`${rest.url}/api-gateway/v1/tier-quotas`);
    expect(response.status).toBe(200);
    const quotas = (await response.json()) as Array<Record<string, unknown>>;
    expect(quotas).toHaveLength(5);
    expect(quotas[0]).toMatchObject({ tier: "FREE", maxLedgers: 1 });
    expect(quotas[4]).toMatchObject({
      tier: "ENTERPRISE",
      maxLedgers: -1,
      maxDirectives: -1,
      aiCfoTokensMax: -1,
      maxCollaboratorsPerLedger: -1,
      maxRepoSizeKb: -1,
    });
    // The owner's decided size limits, 1 MB = 1024 KB (w7/m10).
    expect(quotas.map((quota) => quota.maxRepoSizeKb)).toEqual([
      102_400, 1_048_576, 5_242_880, 20_971_520, -1,
    ]);
    const g = await graphql({
      schema,
      source:
        "{allTierQuotas{tier maxLedgers maxDirectives aiCfoTokensMax maxCollaboratorsPerLedger maxRepoSizeKb}}",
      contextValue: {},
    });
    expect(g.errors).toBeUndefined();
    expect(g.data?.allTierQuotas).toEqual(quotas);
    expect(
      generateV1OpenAPIDocument().paths["/api-gateway/v1/tier-quotas"].get
        ?.security,
    ).toContainEqual({});
  });
});
