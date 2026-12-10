import { render, renderHook, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { compileAppCss, parseRules } from "@/test/tailwind";
import { useCSVParser } from "../../../../hooks/use-csv-parser";
import { PreviewStep } from "..";

vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");

/**
 * At 390 px the German and French labels ran the Continue button past the
 * screen edge with no gap between the buttons (w0/058). jsdom has no layout,
 * so this checks the CSS the row emits; the geometry was measured in a real
 * browser in all 15 languages.
 */
describe("Preview's action row", () => {
  it("wraps with a gap and keeps Continue on the trailing edge", async () => {
    const localization = createLocalization();
    await localization.changeLanguage("de");
    const { result } = renderHook(() => useCSVParser());
    render(
      <LocalizationProvider localization={localization}>
        <PreviewStep
          parseResult={result.current.parseCSV(
            "Datum;Beschreibung;Betrag\n01.08.2026;Bäckerei Brötchen;-4,50",
          )}
          onContinue={vi.fn()}
          onBack={vi.fn()}
          onResultChange={vi.fn()}
        />
      </LocalizationProvider>,
    );

    const back = screen.getByRole("button", { name: "Andere Datei hochladen" });
    const next = screen.getByRole("button", {
      name: "Weiter zur Konfiguration",
    });
    const row = back.parentElement!;
    expect(next.parentElement).toBe(row);

    const rules = parseRules(
      await compileAppCss([...row.classList, ...next.classList]),
    );
    const css = (element: Element) =>
      [...element.classList].map((name) => rules.get(name)).join("\n");
    expect(css(row)).toMatch(/flex-wrap:\s*wrap/);
    expect(css(row)).toMatch(/gap:\s*calc\(var\(--spacing\) \* 2\)/);
    // Inline-start, so a wrapped Continue stays at the far side in RTL too.
    expect(css(next)).toMatch(/margin-inline-start:\s*auto/);
  });
});
