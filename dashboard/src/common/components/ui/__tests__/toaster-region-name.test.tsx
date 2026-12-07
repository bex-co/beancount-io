import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { Toaster } from "../sonner";

// sonner names its region "Notifications" in English unless told otherwise
// (w5/1224); it appends the hotkey after whatever name it is given.

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");

describe("Toaster region name", () => {
  beforeEach(() => {
    // sonner follows the system colour scheme through matchMedia.
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      configurable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        addListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    });
  });

  it.each([
    ["en", "Notifications"],
    ["de", "Benachrichtigungen"],
    ["ja", "通知"],
  ])("names the toast region in %s", async (language, name) => {
    const localization = createLocalization();
    await localization.changeLanguage(language);
    render(
      <LocalizationProvider localization={localization}>
        <Toaster />
      </LocalizationProvider>,
    );
    expect(screen.getByRole("region")).toHaveAccessibleName(
      expect.stringMatching(new RegExp(`^${name} \\S`)),
    );
  });
});
