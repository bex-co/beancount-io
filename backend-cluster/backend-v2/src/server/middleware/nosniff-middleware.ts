import type { Middleware } from "koa";

const NOSNIFF = { "X-Content-Type-Options": "nosniff" };

/**
 * Tells browsers to trust each response's declared type instead of guessing
 * one from its content.
 *
 * Koa's own error handler drops the headers already set and sends only the
 * error's, so a thrown error carries this one too, as `@koa/cors` does with
 * its own. It is the same error that is rethrown, so its answer is unchanged.
 */
export const nosniffMiddleware: Middleware = async (ctx, next) => {
  ctx.set(NOSNIFF);
  try {
    await next();
  } catch (error) {
    if (error instanceof Error) {
      // Reflect.set, because assigning to a frozen error would throw another.
      const { headers } = error as Error & { headers?: object };
      Reflect.set(error, "headers", { ...headers, ...NOSNIFF });
    }
    throw error;
  }
};
