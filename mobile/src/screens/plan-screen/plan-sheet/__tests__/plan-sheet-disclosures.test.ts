import { en } from "../../../../translations/en";
import { localeModules } from "../../../../translations/__tests__/locale-parity";

/**
 * Guideline 3.1.2: before it asks for a subscription, the sheet says how it
 * renews and who charges for it. Each app's text names its own store's
 * account, in every language, and never the other app's store.
 */
describe("the plan sheet's renewal disclosure", () => {
  const catalogs = { en, ...localeModules } as Record<
    string,
    Record<string, unknown>
  >;

  for (const [locale, catalog] of Object.entries(catalogs)) {
    it(`names the App Store's account on iOS and Google Play's on Android: ${locale}`, () => {
      const ios = String(catalog.planRenewalAppStore);
      const android = String(catalog.planRenewalGooglePlay);
      expect([locale, /Apple/.test(ios), /Google Play/.test(ios)]).toEqual([
        locale,
        true,
        false,
      ]);
      expect([
        locale,
        /Google Play/.test(android),
        /Apple/.test(android),
      ]).toEqual([locale, true, false]);
    });
  }
});
