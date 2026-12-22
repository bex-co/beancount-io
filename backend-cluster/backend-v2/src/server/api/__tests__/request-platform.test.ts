import { requestPlatform } from "../request-platform";
import type { Identity } from "../identity";

type Caller = Pick<Identity, "method" | "oauthClientId"> | undefined;

/**
 * ADR 001 D2: the app's plan exemptions last until the store release that
 * sells the plans is live, and `MOBILE_PLAN_LIMITS=true` then ends them for
 * every request, whatever the client says it is. Until then the app's header
 * counts only with a credential the app signs in with.
 */
describe("requestPlatform", () => {
  const appIds = ["beancount-mobile", "mobile-beancount"];
  /**
   * What released app versions sign in with: a session (versions before the
   * OAuth sign-in, and installs that still hold that sign-in) or a token
   * issued to the app's own OAuth client.
   */
  const appCallers: [string, Caller][] = [
    ["a session", { method: "session" }],
    [
      "the app's OAuth token",
      { method: "oauth", oauthClientId: "beancount-mobile" },
    ],
  ];
  /** Everything else that can reach an API surface with the header. */
  const otherCallers: [string, Caller][] = [
    ["an API key", { method: "apikey" }],
    [
      "another OAuth client's token",
      { method: "oauth", oauthClientId: "dcr_mcp_host" },
    ],
    ["an OAuth token naming no client", { method: "oauth" }],
    [
      "the identity client's token",
      { method: "oauth", oauthClientId: "discourse-forum" },
    ],
    ["a workload", { method: "system" }],
    ["no credential", undefined],
  ];
  const each = (callers: [string, Caller][]) =>
    callers.flatMap(([name, caller]) =>
      appIds.map((appId) => ({ name, caller, appId })),
    );

  it.each(each(appCallers))(
    "exempts $name sending $appId while the switch is off",
    ({ caller, appId }) => {
      expect(
        requestPlatform({ "x-app-id": appId }, caller, {
          mobilePlanLimits: false,
        }),
      ).toBe("mobile");
    },
  );

  it.each(each(appCallers))(
    "gives $name sending $appId the web's limits once the switch is on",
    ({ caller, appId }) => {
      expect(
        requestPlatform({ "x-app-id": appId }, caller, {
          mobilePlanLimits: true,
        }),
      ).toBe("web");
    },
  );

  it.each(each(otherCallers))(
    "holds $name sending $appId to the web's limits",
    ({ caller, appId }) => {
      for (const mobilePlanLimits of [false, true]) {
        expect(
          requestPlatform({ "x-app-id": appId }, caller, { mobilePlanLimits }),
        ).toBe("web");
      }
    },
  );

  it.each(
    appCallers.flatMap(([name, caller]) =>
      [
        {},
        { "x-app-id": "some-other-app" },
        { "x-app-id": "BEANCOUNT-MOBILE" },
        { "x-app-id": ["beancount-mobile", "beancount-mobile"] },
      ].map((headers) => ({ name, caller, headers })),
    ),
  )(
    "never exempts $name without the app's header ($headers)",
    ({ caller, headers }) => {
      for (const mobilePlanLimits of [false, true]) {
        expect(requestPlatform(headers, caller, { mobilePlanLimits })).toBe(
          "web",
        );
      }
    },
  );
});
