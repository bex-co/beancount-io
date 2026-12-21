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

  features: {
    /**
     * "Ask Beancount.io", the agent chat (`w1/m32`).
     *
     * **Off.** Flip this constant to `true` to work on the feature; it gates
     * both the Home entry card and the `/agent` route itself, so with it off
     * the screen is unreachable even through a `beancount:///(app)/agent` deep
     * link.
     *
     * Deliberately a plain constant and not an environment variable: the switch
     * is visible in the diff of whoever changes it, and there is no way for a
     * build to end up with the feature on because of what was in someone's
     * shell. Turning it on is a code change and reviewed like one.
     */
    agentChat: false,
  },
};
