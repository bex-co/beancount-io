import http from "http";
import Koa from "koa";
import Router from "@koa/router";
import type { GraphQLSchema } from "graphql";
import { registerGraphqlTransport } from "@/server/graphql/api-gateway";
import { bodyParserMiddleware } from "@/server/middleware/body-parser-middleware";
import { trustProxyHops } from "@/server/client-address";
import type { AppLayers } from "@/foundation/composition";

/**
 * The gateway's GraphQL transport on a local port, behind one trusted proxy
 * hop and the application's body parser. Faking Redis, and identity when a
 * test signs in, is the caller's job.
 */
export async function serveGraphqlTransport(
  schema: GraphQLSchema,
  // With no credential presented, identity resolution never reads it.
  layers = { database: {} } as unknown as AppLayers,
): Promise<{
  post: (
    body: { query: string; variables?: Record<string, unknown> },
    headers?: Record<string, string>,
  ) => Promise<Response>;
  close: () => Promise<void>;
}> {
  const app = new Koa();
  trustProxyHops(app, 1);
  app.use(bodyParserMiddleware());
  const router = new Router();
  const server = http.createServer(app.callback());
  await registerGraphqlTransport(server, router, schema, layers);
  app.use(router.routes());
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const { port } = server.address() as { port: number };
  return {
    post: (body, headers = {}) =>
      fetch(`http://127.0.0.1:${port}/api-gateway/`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    close: () =>
      new Promise((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      ),
  };
}
