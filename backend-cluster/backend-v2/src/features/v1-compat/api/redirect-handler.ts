import Router from "@koa/router";
import { type AppLayers } from "@/foundation/composition";
import { getTokenFromCtx } from "@/features/auth/utils/auth";
import { AppConfig } from "@/config/config";
import { registerRoute } from "@/server/rest/openapi-registry";
import { getAuthCookieFromCtx } from "@/shared/cookie-utils";
import {
  BadUserInputError,
  ForbiddenError,
  UnauthenticatedError,
} from "@/shared/errors";
import { parseLedgerId, base64UrlDecode } from "@/shared/str";
import {
  ledgerEditorRedirectSchema,
  ledgerEditorErrorSchema,
  ledgerEditorOptionalIdQuerySchema,
} from "./redirect-schemas";

/** The dashboard path of a ledger's editor, from `owner/name` or its legacy base64url form. */
function ledgerEditorPath(ledgerId: string): string {
  const { ledgerOwner, ledgerName } = parseLedgerId(
    ledgerId.includes("/") ? ledgerId : base64UrlDecode(ledgerId),
  );
  return `/ledger/${ledgerOwner}/${ledgerName}/files/content`;
}

/**
 * Preserves lang and theme query parameters from request URL to redirect URL
 * @param currentUrl - The URL to redirect to
 * @param requestUrl - The incoming request URL
 * @returns New URL with lang and theme parameters appended if present in request
 */
function preserveQueryParams(currentUrl: string, requestUrl: string): string {
  try {
    const reqUrl = new URL(requestUrl);
    const lang = reqUrl.searchParams.get("lang");
    const theme = reqUrl.searchParams.get("theme");

    if (!lang && !theme) {
      return currentUrl;
    }

    const redirectUrl = new URL(currentUrl);
    if (lang) {
      redirectUrl.searchParams.set("lang", lang);
    }
    if (theme) {
      redirectUrl.searchParams.set("theme", theme);
    }
    return redirectUrl.toString();
  } catch {
    // If URL parsing fails, return original URL
    return currentUrl;
  }
}

export function setV1CompatRedirectRoutes(
  router: Router,
  layers: AppLayers,
  config: AppConfig,
): void {
  const { db, models } = layers.database;

  router.get("/ledger/editor/", async (ctx) => {
    ctx.set("Cache-Control", "no-store");
    const ledgerId = ctx.query.ledgerId as string | undefined;
    const redirect = (url: string) =>
      ctx.redirect(preserveQueryParams(url, ctx.request.href));

    // Only the Authorization header, which old mobile builds send, is exchanged
    // for a one-time token. A browser already carries its session cookie to the
    // dashboard, so it goes straight to the page.
    if (!ctx.headers.authorization) {
      if (!getAuthCookieFromCtx(ctx as never)) {
        throw new BadUserInputError("token not found");
      }
      redirect(
        `${config.dashboard.url}${ledgerId ? ledgerEditorPath(ledgerId) : "/"}`,
      );
      return;
    }

    const session = await models.jwt.verify(db, getTokenFromCtx(ctx) ?? "");
    if (!session) {
      throw new UnauthenticatedError("Invalid or expired token");
    }
    // The same rule as createOneTimeToken.
    if (models.jwt.isCliSession(session)) {
      throw new ForbiddenError(
        "A CLI sign-in cannot open the editor. Sign in from a browser instead.",
      );
    }

    let next: string | undefined;
    if (ledgerId) {
      if (!(await models.user.getById(db, session.userId))) {
        throw new UnauthenticatedError("User not found");
      }
      next = ledgerEditorPath(ledgerId);
    }

    const { id } = await models.magicLinkToken.regenerateToken(session.userId);
    const callbackUrl = new URL(`${config.dashboard.url}/auth/callback`);
    callbackUrl.searchParams.set("oneTimeToken", id);
    if (next) callbackUrl.searchParams.set("next", next);
    redirect(callbackUrl.toString());
  });

  // Register OpenAPI documentation
  registerLedgerEditorOpenAPIRoutes();
}

/**
 * Register ledger editor endpoint with OpenAPI documentation
 */
function registerLedgerEditorOpenAPIRoutes() {
  registerRoute({
    method: "get",
    path: "/ledger/editor/",
    summary: "Redirect to the dashboard's ledger editor",
    description: `Kept for older mobile builds, which open the editor in a web view.

- With an Authorization header, verifies the session token, creates a one-time token and redirects to the dashboard's sign-in callback with it.
- With only the browser's session cookie, redirects straight to the page. No token is created.

With a ledgerId the destination is that ledger's editor; without one it is the dashboard's default page. The lang and theme query parameters are kept.`,
    tags: ["Ledger"],
    security: [{ bearerAuth: [] }],
    request: {
      query: ledgerEditorOptionalIdQuerySchema,
    },
    responses: {
      302: {
        description: "Redirect to the dashboard",
        content: {
          "application/json": {
            schema: ledgerEditorRedirectSchema,
          },
        },
      },
      400: {
        description: "Token not found, or invalid ledgerId format",
        content: {
          "application/json": {
            schema: ledgerEditorErrorSchema,
          },
        },
      },
      401: {
        description: "User not found or token invalid",
        content: {
          "application/json": {
            schema: ledgerEditorErrorSchema,
          },
        },
      },
      403: {
        description: "A CLI sign-in cannot use this link",
        content: {
          "application/json": {
            schema: ledgerEditorErrorSchema,
          },
        },
      },
    },
  });
}
