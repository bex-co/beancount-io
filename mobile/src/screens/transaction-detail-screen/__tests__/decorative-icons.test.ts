import fs from "fs";
import path from "path";

// w21/605: the detail's hero icon, calendar, error, tag, link and metadata icons
// were VoiceOver stops of their own (a vector icon renders as Text, so each
// glyph was read). Source check (the screen needs the native runtime).
const screen = fs.readFileSync(
  path.join(__dirname, "..", "transaction-detail-screen.tsx"),
  "utf8",
);
const compact = screen.replace(/\s+/g, "");

describe("the transaction detail's decorative icons", () => {
  it("hide every in-body Ionicons from assistive technology", () => {
    for (const name of [
      "calendar-outline",
      "warning-outline",
      "pricetag-outline",
      "link-outline",
      "document-text-outline",
    ]) {
      expect(
        compact.includes(
          `<Ioniconsname="${name}"accessibilityElementsHiddenimportantForAccessibility="no"`,
        ),
      ).toBe(true);
    }
  });

  // w23-routine/440: importantForAccessibility is Android-only, so on iOS the
  // glyph stayed an element until accessibilityElementsHidden joined it.
  it("hides the hero icon's whole subtree on iOS and Android", () => {
    expect(
      compact.includes(
        'style={styles.heroIcon}accessible={false}accessibilityElementsHiddenimportantForAccessibility="no-hide-descendants"><AccountTypeIconpostings={iconPostings}payee={entryRowTitle(entry)}/>',
      ),
    ).toBe(true);
  });
});

// w21/690: the list row passed the payee to its icon, so a known brand showed
// its logo there and the category glyph once the entry was opened.
describe("the transaction detail's hero icon", () => {
  it("gets the same brand text as the list row's", () => {
    expect(
      compact.includes(
        "<AccountTypeIconpostings={iconPostings}payee={entryRowTitle(entry)}/>",
      ),
    ).toBe(true);
    const row = fs
      .readFileSync(
        path.join(
          __dirname,
          "..",
          "..",
          "transactions-screen",
          "entry-row",
          "index.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(row.includes("?entryRowTitle(entry):undefined")).toBe(true);
  });
});

// w21/841, w21/842: wording for padding; no stale header while an entry reloads.
describe("the transaction detail's states", () => {
  it("words a padding entry as padding, not as plugin output", () => {
    expect(
      compact.includes(
        'entry.flag==="P"?t("paddingNotice"):t("pluginCopyNotice")',
      ),
    ).toBe(true);
  });

  it("titles and labels a non-transaction source by its kind", () => {
    expect(compact.includes('t("editEntry")')).toBe(true);
    expect(compact.includes("sourceKind(sourceSlice)")).toBe(true);
  });

  it("clears the previous entry's header actions while it loads", () => {
    const loading = compact.slice(compact.indexOf("if(!entry){"));
    expect(loading.slice(0, 900).includes("headerRight:()=>null")).toBe(true);
  });
});
