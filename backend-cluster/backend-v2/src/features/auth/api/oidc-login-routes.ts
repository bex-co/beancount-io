import type Router from "@koa/router";
import type { RouterContext } from "@koa/router";
import type { Context } from "koa";
import type { AppConfig } from "@/config/config";
import { type AppLayers } from "@/foundation/composition";
import {
  OIDC_CALLBACK_PATH,
  OIDC_START_PATH,
} from "@/features/auth/service/oidc-login-service";
import { UNKNOWN_CLIENT_ADDRESS } from "@/server/client-address";
import { identityFromState } from "@/server/rest/identity-middleware";
import { isBrowserSession } from "@/server/api/identity";
import { setAuthCookie } from "@/shared/cookie-utils";

const STATE_COOKIE = "oidcState";

const queryValue = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/** Browser redirects for signing in through the configured OIDC provider. */
export function setOidcLoginRoutes(
  router: Router,
  layers: AppLayers,
  config: Pick<AppConfig, "env">,
): void {
  const oidc = layers.services.oidcLogin;

  /**
   * The account this browser is signed in to, if any. A CLI sign-in is no
   * browser, so it starts and finishes no link (`isBrowserSession`).
   */
  const sessionUserId = (ctx: RouterContext) => {
    const identity = identityFromState(ctx);
    return isBrowserSession(identity, layers.database.models.jwt)
      ? identity.userId
      : undefined;
  };

  router.get(OIDC_START_PATH, async (ctx) => {
    if (!oidc.providerName()) ctx.throw(404);
    ctx.set("Cache-Control", "no-store");
    const { redirectUrl, state } = await oidc.start({
      next: queryValue(ctx.query.next),
      linkTicket: queryValue(ctx.query.link),
      sessionUserId: sessionUserId(ctx),
    });
    if (state) {
      // Binds the callback to the browser that started the sign-in.
      ctx.cookies.set(STATE_COOKIE, state, {
        httpOnly: true,
        secure: ctx.URL.protocol === "https:",
        sameSite: "lax",
        path: OIDC_CALLBACK_PATH,
        maxAge: 10 * 60 * 1000,
      });
    }
    ctx.redirect(redirectUrl);
  });

  router.get(OIDC_CALLBACK_PATH, async (ctx) => {
    if (!oidc.providerName()) ctx.throw(404);
    ctx.set("Cache-Control", "no-store");
    const cookieState = ctx.cookies.get(STATE_COOKIE);
    ctx.cookies.set(STATE_COOKIE, "", { path: OIDC_CALLBACK_PATH, maxAge: 0 });
    const { redirectUrl, session } = await layers.workflows.oidcLogin.finish({
      code: queryValue(ctx.query.code),
      state: queryValue(ctx.query.state),
      cookieState,
      sessionUserId: sessionUserId(ctx),
      ip: ctx.ip || UNKNOWN_CLIENT_ADDRESS,
    });
    if (session) {
      setAuthCookie(
        ctx as unknown as Context,
        session.token,
        session.expireAt,
        config.env === "production",
      );
    }
    ctx.redirect(redirectUrl);
  });
}
