import { Context, Next } from "koa";
import { matchedRoutePath } from "@/server/api/rest-op-id";
import {
  httpRequestDuration,
  httpRequestTotal,
  httpRequestInProgress,
} from "./metrics-definitions";
import {
  getStatusCodeClass,
  validateHttpMethod,
  defaultCardinalityConfig,
  type CardinalityConfig,
} from "./cardinality-control";

// Path prefixes to ignore for metrics collection
const ignorePrefixes: string[] = ["/metrics", "/api-gateway/", "/favicon.ico"];

// Cardinality configuration - use defaults
const cardinalityConfig: CardinalityConfig = defaultCardinalityConfig;

/**
 * The `route` of a request no route answers. Its path is whatever the caller
 * typed, which can name a user or a ledger, so it is never a label.
 */
const UNMATCHED_ROUTE = "unmatched";

/**
 * Record HTTP request metrics with cardinality control
 */
function recordRequestMetrics(
  method: string,
  route: string,
  statusCode: number,
  duration: number,
): void {
  const validatedMethod = validateHttpMethod(method);

  const statusCodeLabel = cardinalityConfig.useStatusCodeClasses
    ? getStatusCodeClass(statusCode)
    : statusCode.toString();

  // Record request duration and count
  httpRequestDuration.observe(
    {
      method: validatedMethod,
      route,
      status_code: statusCodeLabel,
    },
    duration,
  );

  httpRequestTotal.inc({
    method: validatedMethod,
    route,
    status_code: statusCodeLabel,
  });
}

// REST API metrics middleware
export function restMetricsMiddleware() {
  return async (ctx: Context, next: Next) => {
    // Skip metrics collection for configured paths
    if (ignorePrefixes.some((prefix) => ctx.path.startsWith(prefix))) {
      return await next();
    }

    const start = Date.now();

    // Increment in-progress requests
    httpRequestInProgress.inc();

    try {
      await next();
    } catch (error) {
      // Set default status code for unhandled errors
      if (!ctx.status || ctx.status < 400) {
        ctx.status = 500;
      }
      throw error;
    } finally {
      const method = ctx.method;
      const route = matchedRoutePath(ctx) ?? UNMATCHED_ROUTE;
      // Always record metrics in finally block
      const duration = (Date.now() - start) / 1000;
      const statusCode = ctx.status || 500;

      recordRequestMetrics(method, route, statusCode, duration);

      // Decrement in-progress requests
      httpRequestInProgress.dec();
    }
  };
}
