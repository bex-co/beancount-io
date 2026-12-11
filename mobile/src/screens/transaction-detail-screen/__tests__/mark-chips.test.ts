import fs from "fs";
import path from "path";
import { en } from "../../../translations/en";
import { translationLocales } from "../../../translations/__tests__/locale-parity";

// w23-routine/347: the detail's `#tag` and `^link` chips were drawn in the
// accent colour of its controls but were plain Views, so nothing listed the
// other entries on the same trip or invoice. The screen needs the native
// runtime; its wiring is checked on the source, the search it opens in
// `filters/__tests__/scoped-search.test.ts`.
const source = (...parts: string[]) =>
  fs
    .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
    .replace(/\s+/g, "");
const screen = source(
  "transaction-detail-screen",
  "transaction-detail-screen.tsx",
);
const between = (text: string, start: string, end: string) => {
  const from = text.indexOf(start);
  expect(from > -1).toBe(true);
  return text.slice(from, text.indexOf(end, from));
};

describe("a transaction's tag and link chips", () => {
  it("are one button each, for the mark as written", () => {
    expect(
      screen.includes(
        "{entry.tags.map((tag)=>(<MarkChipkey={tag}mark={`#${tag}`}onPress={handlePressMark}/>))}",
      ),
    ).toBe(true);
    expect(
      screen.includes(
        "{entry.links.map((link)=>(<MarkChipkey={link}mark={`^${link}`}onPress={handlePressMark}/>))}",
      ),
    ).toBe(true);
  });

  it("keep the chip's look and say what a tap does", () => {
    const chip = between(screen, "constMarkChip=", "};");
    expect(
      chip.includes(
        '<Pressablestyle={({pressed})=>[styles.chip,pressed&&styles.chipPressed]}onPress={()=>onPress(mark)}accessibilityRole="button"accessibilityLabel={t("showMarkedTransactions",{mark})}>',
      ),
    ).toBe(true);
    expect(
      chip.includes(
        "<Textkey={`mark-${fontScale}`}style={styles.chipText}>{mark}</Text>",
      ),
    ).toBe(true);
    expect(en.showMarkedTransactions).toBe("Show transactions with {{mark}}");
  });

  it("open this ledger's Transactions on the mark, from the tabs already there", () => {
    const press = between(
      screen,
      "consthandlePressMark=useCallback(",
      "[router,ledgerId,guest],",
    );
    expect(
      press.includes(
        "setTransactionSearchForLedger(ledgerId,mark,guest??undefined);",
      ),
    ).toBe(true);
    expect(
      press.includes(
        'router.dismissTo(guest?exampleRoutes.transactions:"/(app)/(tabs)/transactions",);',
      ),
    ).toBe(true);
  });

  it("open an example's Transactions with its own search", () => {
    const provider = source("examples", "example-ledger-provider.tsx");
    expect(
      provider.includes(
        "consttransactionSearch=useMemo(()=>makeVar<ScopedSearch|null>(null),[],);",
      ),
    ).toBe(true);
    expect(
      between(provider, "constguest=useMemo(", "]);").includes(
        "transactionFilters,transactionSearch,selectedTransaction,}),",
      ),
    ).toBe(true);
  });

  it("are named in every shipped language", () => {
    for (const locale of translationLocales()) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const catalog = require(`../../../translations/${locale}`)[locale];
      expect(catalog.showMarkedTransactions.includes("{{mark}}")).toBe(true);
    }
  });
});
