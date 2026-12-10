import http from "node:http";
import Router from "@koa/router";
import Koa from "koa";
import bodyParser from "koa-bodyparser";
import { restErrorMiddleware } from "@/server/rest/error-middleware";

/**
 * A route served over real HTTP on a free local port, behind the REST error
 * middleware and body parser as the gateway serves it. `url` is `path` on
 * that server.
 */
export async function serveRoute(
  register: (router: Router) => void,
  path: string,
): Promise<{ url: string; close: () => void }> {
  const router = new Router();
  router.use(restErrorMiddleware());
  register(router);
  const app = new Koa();
  app.silent = true;
  app.use(bodyParser()).use(router.routes());
  const server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (typeof address !== "object" || !address) throw new Error("no port");
  return {
    url: `http://127.0.0.1:${address.port}${path}`,
    close: () => server.close(),
  };
}
