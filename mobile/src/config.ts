import { isOfficialServerUrl } from "./common/server-url-validation";

/**
 * The build-time default remains useful for development and branded builds.
 * `serverUrlVar` may override it at runtime for a self-hosted deployment.
 */
export const defaultServerUrl =
  process.env.EXPO_PUBLIC_SERVER_URL || "https://beancount.io/";

export const config = {
  project: require("../package.json").name,
  serverUrl: defaultServerUrl,
  // Brand logos on transaction rows are proxied + cached through our
  // opengraph-image service, so the app has no direct third-party (logo.dev)
  // dependency and logo.dev is hit at most once per brand across all users.
  // That service is the default only for a build whose server is Beancount.io.
  // Set EXPO_PUBLIC_LOGO_PROXY_URL to use another proxy. Empty disables logos
  // (rows fall back to glyphs).
  logoProxyUrl:
    process.env.EXPO_PUBLIC_LOGO_PROXY_URL ??
    (isOfficialServerUrl(defaultServerUrl)
      ? "https://opengraph-image.blockeden.xyz/api/logo"
      : ""),
};
