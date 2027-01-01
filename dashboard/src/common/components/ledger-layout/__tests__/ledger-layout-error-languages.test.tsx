/** The ledger's error page speaks one language, its badge too (w31-routine/749). */
import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SUPPORTED_LANGUAGES } from "@/i18n/config";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { LedgerLayoutError } from "../ledger-layout-error";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");
vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>,
}));

const withKey = (messageKey: string) =>
  Object.assign(new Error("Synthetic"), { messageKey });
const BADGES = [
  [withKey("common.errors.serviceUnavailable"), "common.error"],
  [withKey("common.errors.network"), "common.error"],
  [new Error("Synthetic"), "common.error"],
  [withKey("common.errors.unauthenticated"), "common.signInRequired"],
] as const;

/** Spanish and Catalan have the same word for an error as English. */
const SAME_WORD = ["Error"];

describe.each(SUPPORTED_LANGUAGES)("in %s", (language) => {
  it("translates every badge", async () => {
    const localization = createLocalization();
    await localization.changeLanguage(language);
    const { i18n } = localization;
    for (const [error, key] of BADGES) {
      const badge = i18n.t(key);
      if (language !== "en" && !SAME_WORD.includes(badge))
        expect(badge).not.toBe(i18n.t(key, { lng: "en" }));
      const { unmount } = render(
        <LocalizationProvider localization={localization}>
          <LedgerLayoutError
            error={error}
            onBackToDashboard={vi.fn()}
            onRetry={vi.fn()}
          />
        </LocalizationProvider>,
      );
      expect(screen.getByText(badge)).toBeVisible();
      unmount();
    }
  });
});
