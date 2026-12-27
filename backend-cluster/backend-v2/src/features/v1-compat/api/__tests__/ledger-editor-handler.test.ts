import http from "node:http";
import type { AddressInfo } from "node:net";
import Koa from "koa";
import Router from "@koa/router";
import type { AppConfig } from "@/config/config";
import type { AppLayers } from "@/foundation/composition";
import {
  CLI_SESSION_TTL_MINS,
  JwtPostgresModel,
} from "@/features/auth/data/jwt-model";
import { AuthService } from "@/features/auth/service/auth-service";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { COOKIE_NAME } from "@/shared/cookie-utils";
import { base64UrlEncode } from "@/shared/str";
import { setV1CompatRedirectRoutes } from "../redirect-handler";

const DASHBOARD = "https://dashboard.example.test";
const SESSION = "synthetic-session";
const bearer = { authorization: `Bearer ${SESSION}` };
const cliBearer = { authorization: "Bearer synthetic-cli-session" };
const BROWSER_TTL_MINS = 365 * 24 * 60;
/** What the store resolves each token to, with the claims it was minted with. */
const sessions: Record<string, object> = {
  [bearer.authorization]: {
    userId: "user-1",
    tokenId: "session-1",
    issuedAt: 1,
    expiresAt: 1 + BROWSER_TTL_MINS * 60,
    cli: false,
  },
  [cliBearer.authorization]: {
    userId: "user-1",
    tokenId: "session-2",
    issuedAt: 1,
    expiresAt: 1 + CLI_SESSION_TTL_MINS * 60,
    cli: true,
  },
};
const cookie = { cookie: `${COOKIE_NAME}=${SESSION}` };

describe("GET /ledger/editor/", () => {
  const verify = jest.fn();
  const exists = jest.fn();
  const getByIdForUpdate = jest.fn();
  const regenerateToken = jest.fn();
  const jwt = Object.assign(
    new JwtPostgresModel({
      secret: "synthetic-editor-link-secret",
      expMins: BROWSER_TTL_MINS,
    }),
    { verify, exists },
  );
  let server: http.Server;

  beforeAll(async () => {
    const db = { transaction: (run: (tx: unknown) => unknown) => run(db) };
    const models = {
      jwt,
      user: { getByIdForUpdate },
      magicLinkToken: { regenerateToken },
    };
    const router = new Router();
    // As the composition root installs it, ahead of every route.
    router.use(restErrorMiddleware());
    setV1CompatRedirectRoutes(
      router,
      {
        database: { db, models },
        services: {
          auth: new AuthService(
            models as never,
            db as never,
            {} as never,
            {} as never,
            {} as never,
            {} as never,
            async () => false,
          ),
        },
      } as unknown as AppLayers,
      { dashboard: { url: DASHBOARD } } as AppConfig,
    );
    const app = new Koa();
    app.use(router.routes());
    server = http.createServer(app.callback());
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  });

  afterAll(() => new Promise((done) => server.close(done)));

  beforeEach(() => {
    verify
      .mockReset()
      .mockImplementation(
        async (_db, token) => sessions[`Bearer ${token}`] ?? null,
      );
    exists.mockReset().mockResolvedValue(true);
    getByIdForUpdate.mockReset().mockResolvedValue({ id: "user-1" });
    regenerateToken.mockReset().mockResolvedValue({ id: "once" });
  });

  const open = (query: string, headers: Record<string, string>) =>
    fetch(
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/ledger/editor/${query}`,
      { headers, redirect: "manual" },
    );

  const NEXT = "next=%2Fledger%2Falice%2Fbooks%2Ffiles%2Fcontent";
  const legacyId = base64UrlEncode("alice/books");

  it.each([
    ["", "/auth/callback?oneTimeToken=once"],
    [
      "?lang=zh&theme=dark",
      "/auth/callback?oneTimeToken=once&lang=zh&theme=dark",
    ],
    ["?ledgerId=alice/books", `/auth/callback?oneTimeToken=once&${NEXT}`],
    [
      `?ledgerId=${legacyId}&lang=en`,
      `/auth/callback?oneTimeToken=once&${NEXT}&lang=en`,
    ],
  ])("signs a bearer request in: %s", async (query, location) => {
    // An old web view can hold a cookie as well; the header still decides.
    for (const headers of [bearer, { ...bearer, ...cookie }]) {
      const response = await open(query, headers);
      expect(response.status).toBe(302);
      expect(response.headers.get("location")).toBe(`${DASHBOARD}${location}`);
      expect(response.headers.get("cache-control")).toBe("no-store");
      expect(regenerateToken).toHaveBeenLastCalledWith("user-1");
    }
  });

  it.each([
    ["", "/"],
    ["?lang=zh&theme=dark", "/?lang=zh&theme=dark"],
    ["?ledgerId=alice/books", "/ledger/alice/books/files/content"],
    [
      `?ledgerId=${legacyId}&theme=light`,
      "/ledger/alice/books/files/content?theme=light",
    ],
  ])("sends a cookie request to the page: %s", async (query, location) => {
    const response = await open(query, cookie);
    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(`${DASHBOARD}${location}`);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(regenerateToken).not.toHaveBeenCalled();
  });

  it.each(["", "?ledgerId=alice/books"])(
    "answers 401 to an invalid bearer token, even beside a cookie: %s",
    async (query) => {
      const response = await open(query, {
        ...cookie,
        authorization: "Bearer expired",
      });
      expect(response.status).toBe(401);
      expect(regenerateToken).not.toHaveBeenCalled();
    },
  );

  it.each(["", "?ledgerId=alice/books"])(
    "answers 403 to a CLI session, even beside a cookie: %s",
    async (query) => {
      for (const headers of [cliBearer, { ...cliBearer, ...cookie }]) {
        const response = await open(query, headers);
        expect(response.status).toBe(403);
        expect(response.headers.get("location")).toBeNull();
        expect(regenerateToken).not.toHaveBeenCalled();
      }
    },
  );

  it.each([
    ["is gone", null],
    ["is blocked", { id: "user-1", isBlocked: true }],
  ])("answers 401 when the bearer's user %s", async (_state, user) => {
    getByIdForUpdate.mockResolvedValue(user);
    for (const query of ["", "?ledgerId=alice/books"]) {
      const response = await open(query, bearer);
      expect(response.status).toBe(401);
      expect(response.headers.get("location")).toBeNull();
      expect(regenerateToken).not.toHaveBeenCalled();
    }
  });

  it("answers 401 when the session ended before the link was made", async () => {
    exists.mockResolvedValue(false);
    const response = await open("?ledgerId=alice/books", bearer);
    expect(response.status).toBe(401);
    expect(response.headers.get("location")).toBeNull();
    expect(regenerateToken).not.toHaveBeenCalled();
  });

  it.each([
    ["no credential", "", {}],
    ["a malformed ledgerId with a bearer", "?ledgerId=nope", bearer],
    ["a malformed ledgerId with a cookie", "?ledgerId=nope", cookie],
    ["a ledgerId that leaves the path", "?ledgerId=../x", cookie],
  ])("answers 400 to %s", async (_name, query, headers) => {
    const response = await open(query, headers as Record<string, string>);
    expect(response.status).toBe(400);
    expect(regenerateToken).not.toHaveBeenCalled();
  });

  it("answers 500, not a redirect, when the token store fails", async () => {
    regenerateToken.mockRejectedValue(new Error("store down"));
    const response = await open("?ledgerId=alice/books", bearer);
    expect(response.status).toBe(500);
    expect(response.headers.get("location")).toBeNull();
  });
});
