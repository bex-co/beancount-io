import { requestPlatform } from "../request-platform";

/**
 * ADR 001 D2: the app's plan exemptions last until the store release that
 * sells the plans is live, and `MOBILE_PLAN_LIMITS=true` then ends them for
 * every request, whatever the client says it is.
 */
describe("requestPlatform", () => {
  const appIds = ["beancount-mobile", "mobile-beancount"];

  it.each(appIds)("exempts the app (%s) while the switch is off", (appId) => {
    expect(
      requestPlatform({ "x-app-id": appId }, { mobilePlanLimits: false }),
    ).toBe("mobile");
  });

  it.each(appIds)(
    "gives the app (%s) the web's limits once the switch is on",
    (appId) => {
      expect(
        requestPlatform({ "x-app-id": appId }, { mobilePlanLimits: true }),
      ).toBe("web");
    },
  );

  it.each([
    [{}],
    [{ "x-app-id": "some-other-app" }],
    [{ "x-app-id": ["beancount-mobile", "beancount-mobile"] }],
  ])("never exempts another client (%j)", (headers) => {
    for (const mobilePlanLimits of [false, true]) {
      expect(requestPlatform(headers, { mobilePlanLimits })).toBe("web");
    }
  });
});
