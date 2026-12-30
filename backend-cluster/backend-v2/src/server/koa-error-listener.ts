import type Router from "@koa/router";
import type Koa from "koa";
import { routeOpId } from "@/server/api/rest-op-id";
import { queryFailureCause } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";

const serverLogger = logger.child({ module: "start-server" });

/** Logs what no middleware caught, for Koa's `error` event. */
export function koaErrorListener(
  router: Router,
): (err: Error, ctx: Koa.Context) => void {
  return (err, ctx) => {
    serverLogger.error("Unhandled Koa error", {
      error: err.message,
      stack: err.stack,
      method: ctx.method,
      // The route, never the URL: a path or query can carry a secret, such
      // as the device code of the deprecated CLI-login spellings.
      opId: routeOpId(router, ctx.method, ctx.path),
      status: ctx.status,
      cause: queryFailureCause(err),
    });
  };
}
