import "reflect-metadata";
import "dotenv/config";

import { config, type AppConfig } from "@/config/config";
import Koa from "koa";
import Router from "@koa/router";
import http from "http";

import cookie from "koa-cookie";
import { restMetricsMiddleware } from "@/metrics/koa-middleware";
import { firstChars } from "@/shared/errors";
import { queryFailureCause } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import { cookieDomainNeedsConfig } from "@/shared/cookie-utils";
import { readSelfHost } from "@/config/self-host";
import { checkPlaceholderSecrets } from "@/config/placeholder-secrets";
import { asyncContextMiddleware } from "./middleware/async-context-middleware";
import { bodyParserMiddleware } from "./middleware/body-parser-middleware";
import { compressionMiddleware } from "./middleware/compression-middleware";
import { corsMiddleware } from "./middleware/cors-middleware";
import { nosniffMiddleware } from "./middleware/nosniff-middleware";
import { koaErrorListener } from "./koa-error-listener";
import { createOrphanedHostCookieMiddleware } from "./middleware/orphaned-host-cookie-middleware";

import { buildAppLayers } from "@/foundation";
import { type AppLayers } from "@/foundation/composition";
import { assembleApi } from "./api/composition-root";
import { setAuditSink } from "./api/audit";
import { prefixedNanoidBase58 } from "@/shared/nanoid-base58";
import { JobScheduler } from "@/scheduler";
import { runStartupLlmProbe } from "@/features/llm/utils/llm-probe";
import { SshProxyServer } from "@/features/gitea/ssh/ssh-proxy-server";
import { SshAuthenticator } from "@/features/gitea/ssh/ssh-authenticator";
import { trustProxyHops } from "@/server/client-address";
import { v1FallbackMiddleware } from "@/server/rest/v1-envelope";
import { learnExternalGitHost } from "@/shared/gitea-utils";

const serverLogger = logger.child({ module: "start-server" });

export async function startServer(): Promise<void> {
  // Before anything listens or connects: a production server whose secrets are
  // still the public .env.example placeholders (w1/m1/003), or whose
  // AUTH_SECRET is blank, exits here.
  checkPlaceholderSecrets();

  const app = new Koa();
  const httpServer = http.createServer(app.callback());
  const router = new Router();

  app.on("error", koaErrorListener(router));

  process.on("uncaughtException", (err: Error) => {
    serverLogger.error("Uncaught exception", {
      error: err.message,
      stack: err.stack,
      cause: queryFailureCause(err),
    });
    process.exit(1);
  });

  process.on("unhandledRejection", (reason: unknown) => {
    serverLogger.error("Unhandled promise rejection", {
      reason: reason instanceof Error ? reason.message : String(reason),
      stack: reason instanceof Error ? reason.stack : undefined,
      cause: queryFailureCause(reason),
    });
  });

  trustProxyHops(app, config.server.trustedProxyHops);
  // First, so a body the parser refuses is covered too.
  app.use(nosniffMiddleware);
  // Around everything that sets a body.
  app.use(compressionMiddleware(config));
  app.use(bodyParserMiddleware());

  // Add async context middleware (must be early in the chain)
  // This enables automatic correlation ID propagation throughout the request
  app.use(asyncContextMiddleware);

  // Add cookie middleware
  app.use(cookie());

  app.use(corsMiddleware(config));

  // Add metrics middleware for REST API
  app.use(restMetricsMiddleware());

  // Before anything builds a clone URL: a self-hosted stack with no configured
  // Git host learns its own from Gitea instead of advertising beancount.io's.
  await learnExternalGitHost(config.gitea, {
    selfHost: config.selfHost,
    adminUser: config.favaApi.adminUser,
    adminPassword: config.favaApi.adminPassword,
  });

  const layers: AppLayers = await buildAppLayers(config);

  if (config.selfHost) {
    logger.warn(
      "SELF_HOST is on: sign-ups are not email-verified, no plan limits apply, and sign-up closes once the first account exists.",
    );
  }
  const selfHostSetting = readSelfHost();
  if (selfHostSetting.unrecognized !== undefined) {
    // Stays off, so a typo cannot relax a managed deployment, but say so: the
    // operator would otherwise meet a verification code that no mail provider
    // will ever send.
    logger.warn(
      "SELF_HOST is set to a value that is neither on nor off, so it is OFF. Use true or false.",
      { value: firstChars(selfHostSetting.unrecognized, 40) },
    );
  }

  if (
    config.env === "production" &&
    cookieDomainNeedsConfig(process.env.DASHBOARD_URL)
  ) {
    logger.warn(
      "AUTH_COOKIE_DOMAIN is unset but DASHBOARD_URL is not under beancount.io: browsers will reject the sign-in cookie. Set it to the parent domain of the dashboard and API hosts.",
    );
  }

  // TEMPORARY (safe to delete after 2026-10-21) — retire the __Host-authSess
  // sessions stranded by the c8fee979d7 revert. See the middleware's docblock.
  //
  // Production-only: the __Host- prefix mandates Secure, and Koa's cookies
  // library throws "Cannot send secure cookie over unencrypted connection" on
  // plain HTTP. Development never issued this cookie name in the first place.
  if (config.env === "production") {
    app.use(
      createOrphanedHostCookieMiddleware(
        layers.database.models,
        layers.database.db,
      ),
    );
  }

  // Initialize scheduler at top level (infrastructure concern)
  const scheduler = new JobScheduler(layers, config);
  scheduler.start();

  // Probe Path B once at boot so a dead/missing LLM credential shows up in the
  // logs immediately, not on the first user's scan-receipt (ADR 0011 D6).
  // Fire-and-forget: never blocks or fails boot.
  runStartupLlmProbe();

  // One composition root assembles all three surfaces onto this router
  // (ADR 0006 D1); the manifest it returns is what the drift guards in
  // `server/api/__tests__/` check the op-class table against.
  // The audit trail's durable sink (ADR 0006 审计). Installed here rather than
  // constructed inside the emitter so that unit tests — and anything else that
  // never calls this — record to the log alone and need no database.
  setAuditSink(async (event) => {
    await layers.database.models.auditEvent.create(layers.database.db, {
      id: prefixedNanoidBase58("aud_"),
      op: event.op,
      userId: event.userId,
      method: event.method,
      tokenId: event.tokenId,
      ledgerId: event.ledgerId,
      outcome: event.outcome,
      at: event.at,
    });
  });

  await assembleApi(httpServer, router, { layers, config });

  // Ahead of the router, so an unmatched v1 path or method is answered in
  // the v1 envelope rather than Koa's plain text (w1/222).
  app.use(v1FallbackMiddleware());
  app.use(router.routes());
  app.use(router.allowedMethods());

  httpServer.listen(config.server.port, () => {
    logger.debug(`Server ready at http://localhost:${config.server.port}`);

    // Log Swagger UI URLs in non-production environments
    if (config.env !== "production") {
      logger.debug(
        `API Documentation (Swagger UI) available at http://localhost:${config.server.port}/api-docs`,
      );
      logger.debug(
        `Admin API Documentation (Swagger UI) available at http://localhost:${config.server.port}/api-admin-docs`,
      );
    }
  });

  // Git over SSH (ADR 0004). Off unless a host key is configured: taking over
  // :2222 with a key nobody has seen gives every existing client the same
  // warning a man-in-the-middle would, so it must be a deliberate switch.
  const sshProxy = await startSshProxy(layers, config);

  // Setup graceful shutdown
  setupGracefulShutdown(httpServer, scheduler, sshProxy);
}

async function startSshProxy(
  layers: AppLayers,
  config: AppConfig,
): Promise<SshProxyServer | null> {
  if (!config.sshProxy.enabled) return null;
  if (!config.sshProxy.hostKey) {
    // Worth being blunt: the compose file publishes this port and Gitea no
    // longer does, so without a host key nothing answers it and git over SSH is
    // down — a state that otherwise shows up only as "connection refused" on a
    // user's machine.
    logger.error(
      "SSH_PROXY_HOST_KEY is empty, so git over SSH is DOWN: the published port has no listener. " +
        "Set it to Gitea's host key (_infra/print-ssh-host-key.sh) and restart.",
      { port: config.sshProxy.port },
    );
    return null;
  }

  // `sshUrl` on the GraphQL Ledger type is built from GITEA_SSH_PORT, while the
  // listener binds SSH_PROXY_PORT. They are separate variables that have to
  // agree by hand, so drift would have us handing users an address nothing
  // serves — a failure that surfaces as an unexplained connection refused on
  // the client, far from its cause.
  if (config.gitea.sshPort !== config.sshProxy.port) {
    logger.warn(
      "advertised SSH port does not match the proxy's listening port",
      {
        advertised: config.gitea.sshPort,
        listening: config.sshProxy.port,
        hint: "GITEA_SSH_PORT is what sshUrl tells clients to use; set it to the published SSH_PROXY_PORT",
      },
    );
  }

  const server = new SshProxyServer(
    {
      port: config.sshProxy.port,
      hostKeys: [config.sshProxy.hostKey],
      gitea: {
        host: config.gitea.internalHostname,
        port: config.gitea.httpPort,
      },
      ledgerApiBaseUrl: config.favaApi.baseUrl,
    },
    new SshAuthenticator(
      layers.clients.giteaClientFactory,
      layers.database.models.user,
      layers.database.db,
    ),
    {
      models: layers.database.models,
      db: layers.database.db,
      stripe: layers.services.stripe,
      stores: layers.services.storeBilling,
      cacheHelper: layers.clients.cacheHelper,
    },
  );

  try {
    await server.listen();
    return server;
  } catch (err) {
    // A port already in use here means Gitea still holds it — surface that
    // rather than running with SSH silently unproxied.
    logger.error("failed to start the SSH proxy", {
      port: config.sshProxy.port,
      err: (err as Error).message,
    });
    throw err;
  }
}

/**
 * Setup graceful shutdown handlers for SIGTERM and SIGINT
 * Stops scheduler and closes HTTP server cleanly
 */
function setupGracefulShutdown(
  server: http.Server,
  scheduler: JobScheduler,
  sshProxy: SshProxyServer | null,
): void {
  const shutdown = async (signal: string) => {
    logger.info(`Received ${signal}, starting graceful shutdown`);

    // Stop scheduler first to prevent new job executions
    scheduler.stop();
    // Stop accepting SSH before the HTTP server goes, so a push in flight is
    // not cut off by the process exiting underneath it.
    void sshProxy?.close();

    // Stop HTTP server
    server.close(() => {
      logger.info("HTTP server closed");
      process.exit(0);
    });

    // Force exit after 10 seconds if graceful shutdown hangs
    setTimeout(() => {
      logger.error("Forcing shutdown after timeout");
      process.exit(1);
    }, 10000);
  };

  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
