import http from "node:http";
import Koa from "koa";
import Router from "@koa/router";
import type { AppConfig } from "@/config/config";
import { setGitProxyHandler } from "../git-proxy-handler";

/**
 * The HTTPS git proxy on a loopback port, in front of `giteaUrl`, signing in
 * any Gitea username with the password `pw`. Every ledger belongs to
 * `ledgerOwnerId`, whose limits come from whatever the test makes
 * `getUserTierLimits` answer. Resolves to its base URL and the server.
 */
export async function startHttpsProxy(
  giteaUrl: string,
  ledgerOwnerId: string,
): Promise<{ url: string; server: http.Server }> {
  const router = new Router();
  setGitProxyHandler(
    router,
    {
      database: {
        db: {},
        models: {
          user: {
            getUserByUsername: async () => ({
              id: ledgerOwnerId,
              ledger_password: "pw",
            }),
          },
        },
      },
      services: { stripe: {}, storeBilling: {} },
      clients: { cacheHelper: { del: async () => undefined } },
    } as never,
    {
      gitea: { internalBaseUrl: giteaUrl },
      gitHttp: { passwordAuth: "allow" },
      dashboard: { url: "https://app.example.com" },
      favaApi: { baseUrl: "http://127.0.0.1:9" },
    } as unknown as AppConfig,
  );
  const app = new Koa();
  app.silent = true;
  app.use(router.routes());
  const server = http.createServer(app.callback());
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  return { url: `http://127.0.0.1:${port}`, server };
}
