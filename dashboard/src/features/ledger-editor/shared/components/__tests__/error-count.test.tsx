import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { ErrorCount } from "../error-count";

vi.unmock("@/common/hooks/use-translations");
vi.unmock("react-i18next");
vi.unmock("@/i18n");

it.each([
  ["en", "1,044", "1,044 errors"],
  ["fa", "۱٬۰۴۴", "۱٬۰۴۴ خطا"],
])(
  "matches the file error badge to its localized tooltip in %s",
  async (language, count, tooltip) => {
    const localization = createLocalization();
    await localization.changeLanguage(language);
    render(
      <LocalizationProvider localization={localization}>
        <ErrorCount count={1044} />
      </LocalizationProvider>,
    );

    const badge = screen.getByTitle(tooltip);
    expect(badge).toHaveTextContent(count);
    expect(badge).toHaveClass("tabular-nums");
  },
);
