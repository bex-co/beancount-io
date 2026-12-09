import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DirectiveType } from "@/common/types/journal";
import { createLocalization } from "@/i18n/init";
import { LocalizationProvider } from "@/i18n/provider";
import { JournalFilters } from "../journal-filters";

/**
 * Each panel the filter bar opens is a dialog, and a screen reader announces
 * it by name: "Entry types" at every width, and "View" where the narrower
 * layout folds what each row shows into a panel of its own (w5/1243). Uses
 * the real catalogs, so the names are the shipped strings.
 */
vi.unmock("react-i18next");
vi.unmock("@/common/hooks/use-translations");
vi.unmock("@/i18n");

/** Narrower than `xl` the bar takes its compact layout. */
function setNarrow(narrow: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: narrow && query === "(max-width: 1279px)",
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
}

async function renderFilters(
  language: "en" | "de" | "pt",
  selectedDirectiveTypes = [DirectiveType.TRANSACTION],
) {
  const localization = createLocalization();
  await localization.changeLanguage(language);
  render(
    <LocalizationProvider localization={localization}>
      <JournalFilters
        selectedDirectiveTypes={selectedDirectiveTypes}
        onDirectiveTypesChange={vi.fn()}
        selectedTransactionSubtypes={[]}
        onTransactionSubtypesChange={vi.fn()}
        selectedDocumentSubtypes={[]}
        onDocumentSubtypesChange={vi.fn()}
        selectedCustomSubtypes={[]}
        onCustomSubtypesChange={vi.fn()}
        showMetadata={false}
        onShowMetadataChange={vi.fn()}
        showPostings={false}
        onShowPostingsChange={vi.fn()}
        onDensityChange={vi.fn()}
      />
    </LocalizationProvider>,
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("prioritizes the Portuguese types summary when the toolbar is narrow", async () => {
  setNarrow(true);
  await renderFilters("pt", [DirectiveType.TRANSACTION, DirectiveType.BALANCE]);

  const trigger = screen.getByRole("button", {
    name: /Tipos de lançamento.*Transação, Saldo/,
  });
  expect(within(trigger).getByText("Tipos de lançamento")).toHaveClass(
    "sr-only",
    "@lg/journal-filters:not-sr-only",
  );
  expect(within(trigger).getByText("Transação, Saldo")).not.toHaveClass(
    "sr-only",
  );
  expect(
    trigger.closest('[class~="@container/journal-filters"]'),
  ).not.toBeNull();
});

describe.each([
  { language: "en", entryTypes: "Entry types", view: "View" },
  { language: "de", entryTypes: "Eintragstypen", view: "Anzeige" },
] as const)("the Journal's filter panels in $language", (names) => {
  it.each([
    ["wide", false],
    ["compact", true],
  ])("names the Entry types panel in the %s layout", async (_, narrow) => {
    setNarrow(narrow);
    await renderFilters(names.language);

    await userEvent.click(
      screen.getByRole("button", { name: new RegExp(`^${names.entryTypes}`) }),
    );

    // The named dialog is the one holding the chips, Transaction pressed.
    const panel = screen.getByRole("dialog", { name: names.entryTypes });
    expect(
      within(panel).getAllByRole("button", { pressed: true }),
    ).toHaveLength(1);
  });

  it("names the View panel in the compact layout", async () => {
    setNarrow(true);
    await renderFilters(names.language);

    await userEvent.click(screen.getByRole("button", { name: names.view }));

    expect(
      screen.getByRole("dialog", { name: names.view }),
    ).toBeInTheDocument();
  });
});
