import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { writesDecimalComma } from "../../../common/number-locale";
import {
  addPosting,
  choosePostingReading,
  createInitialPostings,
  createPrefilledPostings,
  hasUnparsedAmount,
  hasUnsettledAmount,
  readTypedAmount,
  recordedAmountNote,
  removePosting,
  updatePostingAccount,
  updatePostingAmount,
  validatePostings,
  type AmountReading,
  type Posting,
} from "../postings-utils";
import {
  buildBudgetEntry,
  readBudgetAmount,
} from "../../budget-screen/build-budget-entry";

/**
 * w23-routine/384: a pasted English "1,250" was booked as 1.250 USD, where the
 * dashboard books 1250. A lone group of three after one mark is now read as
 * the dashboard's `parseTypedAmount` reads it (w2/120, w5/1473): by the app
 * language, a comma-decimal one asking which amount was meant.
 */

const decimal = (value: string): AmountReading => ({
  kind: "decimal",
  decimal: value,
});
const ambiguous = (grouped: string, value: string): AmountReading => ({
  kind: "ambiguous",
  grouped,
  decimal: value,
});
const invalid: AmountReading = { kind: "invalid" };

describe("a typed amount, read in the app language", () => {
  // [language, typed text, reading]. German writes "1,25", Persian its own
  // digits with "٫" as the decimal and "٬" between groups.
  const table: [string, string, AmountReading][] = [
    // English: the comma groups, the point is the decimal.
    ["en", "1,250", decimal("1250")],
    ["en", "1.250", decimal("1.250")],
    ["en", "-1,250", decimal("-1250")],
    ["en", "1,234", decimal("1234")],
    ["en", "4,50", decimal("4.50")],
    ["en", "1,5", decimal("1.5")],
    ["en", "0,500", decimal("0.500")],
    ["en", "01,500", decimal("1.500")],
    ["en", "1234,567", decimal("1234.567")],
    ["en", "1,234.56", decimal("1234.56")],
    ["en", "1,234,567.89", decimal("1234567.89")],
    ["en", "1.234,56", decimal("1234.56")],
    ["en", "1 234,56", decimal("1234.56")],
    ["en", "1’234.50", decimal("1234.50")],
    ["en", "۱,۲۵۰", decimal("1250")],
    // A decimal mark with no digits after it after a grouped whole is the
    // amount so far while its fraction is typed, as the dashboard reads it
    // and bea's grammar reads `1,234.`: `1,234.` and `1.234,` are the
    // grouped whole so far. The mark that groups in that spelling refuses:
    // `1,234,` could still grow a group, and `1.234.` is no spelling.
    ["en", "1,234.", decimal("1234")],
    ["en", "1.234,", decimal("1234")],
    ["de", "1,234.", decimal("1234")],
    ["de", "1.234,", decimal("1234")],
    ["en", "-1,234.", decimal("-1234")],
    ["en", "1,234,567.", decimal("1234567")],
    ["de", "1.234.567,", decimal("1234567")],
    ["en", "12,34,567.", decimal("1234567")],
    ["en", "1,00,000.", decimal("100000")],
    ["fa", "۱٬۲۳۴.", decimal("1234")],
    ["fa", "۱٬۲۳۴٫", decimal("1234")],
    ["en", "1,234,", invalid],
    ["de", "1,234,", invalid],
    ["en", "1.234.", invalid],
    ["de", "12,34,567,", invalid],
    // The ledger's exponent form, as the dashboard reads it: `1e3` is 1000
    // there, and pasting it here booked nothing.
    ["en", "1e3", decimal("1000")],
    ["en", "1.5e-2", decimal("0.015")],
    ["en", "-12e2", decimal("-1200")],
    ["en", "1,5e2", invalid],
    // A tab groups three digits, as the dashboard's whitespace grouping does:
    // a spreadsheet paste keeps the tab a copied range puts between cells.
    ["en", "1\t234.56", decimal("1234.56")],
    ["en", "1,250 USD", invalid],
    ["en", "$20", invalid],
    ["en", "", invalid],
    ["zh", "1,250", decimal("1250")],
    // German: a lone group could be either, so both readings come back.
    ["de", "1,250", ambiguous("1250", "1.250")],
    ["de", "1.250", ambiguous("1250", "1.250")],
    ["de", "-1.250", ambiguous("-1250", "-1.250")],
    ["de", "999,999", ambiguous("999999", "999.999")],
    ["de", "1.234,56", decimal("1234.56")],
    ["de", "-12.345,6", decimal("-12345.6")],
    ["de", "1.234.567", decimal("1234567")],
    ["de", "4,50", decimal("4.50")],
    ["de", "1,5", decimal("1.5")],
    ["de", "12,5", decimal("12.5")],
    ["de", "-12.50", decimal("-12.50")],
    ["de", "1234", decimal("1234")],
    ["de", "0,500", decimal("0.500")],
    ["de", "1,234.56", decimal("1234.56")],
    ["de", "1 234,56", decimal("1234.56")],
    ["de", "1.23,456", invalid],
    ["de", "1,250 €", invalid],
    ["fr", "1 234,56", decimal("1234.56")],
    ["fr", "1,250", ambiguous("1250", "1.250")],
    // Persian: "٫" is its decimal, so it reads as English does.
    ["fa", "۱٬۲۵۰٫۵۰", decimal("1250.50")],
    ["fa", "۱٬۲۵۰", decimal("1250")],
    ["fa", "۱٫۲۵۰", decimal("1.250")],
    ["fa", "۱۲٫۵۰", decimal("12.50")],
    ["fa", "۱,۲۵۰", decimal("1250")],
    ["fa", "‏−۱۲٫۵۰", decimal("-12.50")],
    ["fa", "۱٬۲۳٬۴", invalid],
  ];

  it("reads each text as the dashboard does", () => {
    for (const [language, text, reading] of table) {
      expect([
        language,
        text,
        readTypedAmount(text, 2, writesDecimalComma(language)),
      ]).toEqual([language, text, reading]);
    }
  });

  it("reads a lone group as thousands in a zero-decimal currency, in every language", () => {
    for (const language of ["en", "de", "fa"]) {
      const comma = writesDecimalComma(language);
      expect(readTypedAmount("1.500", 0, comma)).toEqual(decimal("1500"));
      expect(readTypedAmount("1,500", 0, comma)).toEqual(decimal("1500"));
      expect(readTypedAmount("0,500", 0, comma)).toEqual(decimal("0.500"));
      expect(readTypedAmount("1,500.", 0, comma)).toEqual(decimal("1500"));
      expect(readTypedAmount("1.500,", 0, comma)).toEqual(decimal("1500"));
    }
  });

  it("knows the comma-decimal languages as Intl does, Persian not among them", () => {
    const {
      translationLocales,
    } = require("../../../translations/__tests__/locale-parity");
    for (const locale of translationLocales() as string[]) {
      const intlDecimal = new Intl.NumberFormat(locale)
        .formatToParts(1.5)
        .find((part) => part.type === "decimal")?.value;
      expect([locale, writesDecimalComma(locale)]).toEqual([
        locale,
        intlDecimal === ",",
      ]);
    }
    expect(writesDecimalComma("fa")).toBe(false);
    expect(writesDecimalComma("de-AT")).toBe(true);
  });
});

describe("New Transaction with a lone group of three", () => {
  const accounts = (postings: Posting[]) =>
    updatePostingAccount(
      updatePostingAccount(postings, 0, "Assets:Bank:Checking"),
      1,
      "Expenses:Food:Groceries",
    );
  const form = () => accounts(createInitialPostings("", "", 2));

  it("books a pasted English 1,250 as 1250 and says so", () => {
    const [paid, auto] = updatePostingAmount(form(), 0, "-1,250", 2, false);
    expect(paid.amount).toBe("-1250");
    expect(paid.readings).toBe(undefined);
    expect(auto.amount).toBe("1250.00");
    expect(auto.amountInput).toBe("1250.00");
    expect(validatePostings([paid, auto])).toBe(null);
    expect(recordedAmountNote(paid.amountInput, paid.amount, 2, false)).toBe(
      "1250",
    );
  });

  it("books a grouped amount typed up to its decimal mark", () => {
    const [paid, auto] = updatePostingAmount(form(), 0, "-1,234.", 2, false);
    expect(paid.amount).toBe("-1234");
    expect(auto.amount).toBe("1234.00");
    expect(validatePostings([paid, auto])).toBe(null);
  });

  it("asks in German, and keeps Done off until a reading is picked", () => {
    const asked = updatePostingAmount(form(), 0, "-1.250", 2, true);
    expect(asked[0].amount).toBe(null);
    expect(asked[0].readings).toEqual({
      grouped: "-1250",
      decimal: "-1.250",
    });
    // The form's Done reads `validatePostings`; the remainder is no verdict.
    expect(validatePostings(asked)).toBe("ambiguousAmount");
    expect(hasUnsettledAmount(asked[0])).toBe(true);
    // Not the "use digits" error: the text is readable, twice over.
    expect(hasUnparsedAmount(asked[0])).toBe(false);

    const grouped = choosePostingReading(asked, 0, "-1250", 2, true);
    expect(grouped[0].amount).toBe("-1250");
    expect(grouped[0].amountInput).toBe("-1.250");
    expect(grouped[0].readings).toBe(undefined);
    expect(grouped[1].amountInput).toBe("1250,00");
    expect(validatePostings(grouped)).toBe(null);
    expect(
      recordedAmountNote(grouped[0].amountInput, grouped[0].amount, 2, true),
    ).toBe("1250");

    const decimals = choosePostingReading(asked, 0, "-1.250", 2, true);
    expect(decimals[0].amount).toBe("-1.250");
    // The auto row in German notation, never a bare "1.250".
    expect(decimals[1].amountInput).toBe("1,250");
    expect(decimals[1].amount).toBe("1.250");
    expect(validatePostings(decimals)).toBe(null);
    expect(
      recordedAmountNote(decimals[0].amountInput, decimals[0].amount, 2, true),
    ).toBe("1,250");
  });

  it("keeps the pick when only the sign changes, and asks again for new digits", () => {
    const asked = updatePostingAmount(form(), 0, "-1.250", 2, true);
    const picked = choosePostingReading(asked, 0, "-1250", 2, true);
    const flipped = updatePostingAmount(picked, 0, "1.250", 2, true);
    expect(flipped[0].amount).toBe("1250");
    expect(flipped[0].readings).toBe(undefined);
    const retyped = updatePostingAmount(flipped, 0, "2.250", 2, true);
    expect(retyped[0].amount).toBe(null);
    expect(retyped[0].readings).toEqual({
      grouped: "2250",
      decimal: "2.250",
    });
  });

  it("reads the German auto row's own text back as what it shows", () => {
    const asked = updatePostingAmount(form(), 0, "-1,250", 2, true);
    const decimals = choosePostingReading(asked, 0, "-1.250", 2, true);
    // Turned into a typed row by Add posting, then sign-flipped.
    const typed = addPosting(decimals, 2, true);
    expect(typed[1].amountInput).toBe("1,250");
    const flipped = updatePostingAmount(typed, 1, "-1,250", 2, true);
    expect(flipped[1].amount).toBe("-1.250");
    expect(flipped[1].readings).toBe(undefined);
  });

  it("keeps an unpicked last row when the row after it is removed", () => {
    const three = addPosting(form(), 2, true);
    const asked = updatePostingAmount(three, 1, "1.250", 2, true);
    const removed = removePosting(asked, 2, 2, true);
    expect(removed[1].isAuto).toBe(false);
    expect(removed[1].amountInput).toBe("1.250");
    expect(removed[1].readings).toEqual({ grouped: "1250", decimal: "1.250" });
  });

  it("writes a receipt's total in the app language", () => {
    const [paid, auto] = createPrefilledPostings(
      "Assets:Bank",
      "Expenses:Food",
      "12.50",
      2,
      true,
    );
    expect(paid.amountInput).toBe("-12,50");
    expect(paid.amount).toBe("-12.50");
    expect(auto.amountInput).toBe("12,50");
  });

  it("says nothing for text the language does not decide", () => {
    for (const [text, amount, comma] of [
      ["4,50", "4.50", true],
      ["1,234.56", "1234.56", false],
      ["1.250", "1.250", false],
      ["1,250", "1.250", true],
      ["1,500", "1500", false],
    ] as const) {
      const minorUnits = text === "1,500" ? 0 : 2;
      expect([
        text,
        recordedAmountNote(text, amount, minorUnits, comma),
      ]).toEqual([text, null]);
    }
    expect(recordedAmountNote("1.250", null, 2, true)).toBe(null);
  });

  it("puts the note and its choices under every row, behind Done", () => {
    const source = fs
      .readFileSync(
        path.join(__dirname, "..", "multi-postings-transaction-screen.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      source.includes(
        "constcanSave=validationError===null&&dateNotice===null&&!saved&&!metaFailed;",
      ),
    ).toBe(true);
    expect(source.includes("<AmountReadingNote")).toBe(true);
    expect(source.includes("readings={posting.readings}")).toBe(true);
    expect(source.includes("onChoose={onChooseReading}")).toBe(true);
    expect(
      source.includes("constcommaDecimal=writesDecimalComma(locale);"),
    ).toBe(true);
    expect(
      source.includes(
        "updatePostingAmount(prev,i,input,minorUnits,commaDecimal,)",
      ),
    ).toBe(true);
  });
});

describe("Add Budget with a lone group of three", () => {
  const written = (number: string) =>
    buildBudgetEntry({
      account: "Expenses:Food",
      interval: "MONTHLY",
      number,
      currency: "USD",
      date: new Date(2026, 11, 12),
    }).budget?.amount.number;

  it("reads it by the app language, as New Transaction does", () => {
    expect(readBudgetAmount("1,250", 2, false)).toEqual(decimal("1250"));
    expect(readBudgetAmount("+1.250", 2, true)).toEqual(
      ambiguous("1250", "1.250"),
    );
    expect(readBudgetAmount("49,99", 2, true)).toEqual(decimal("49.99"));
  });

  it("writes the decimal read or picked", () => {
    expect(written("1,250")).toBe("1250");
    // The screen hands over a German pick as the ledger decimal.
    expect(written("1.250")).toBe("1.250");
    expect(written("1250")).toBe("1250");
    const source = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "..",
        "add-budget-screen",
        "add-budget-screen.tsx",
      ),
      "utf8",
    );
    expect(source.includes("number: amountNumber ?? amount,")).toBe(true);
    expect(source.includes("setAmountPick(null);")).toBe(true);
  });
});

type Node = { type: unknown; props: Record<string, any>; children: unknown[] };

function loadNote(): (props: Record<string, unknown>) => Node | null {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "amount-reading-note.tsx"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
      },
    },
  ).outputText;
  const react = {
    createElement: (
      type: unknown,
      props: any,
      ...children: unknown[]
    ): Node => ({
      type,
      props: props ?? {},
      children: children.flat().filter((c) => c != null && c !== false),
    }),
  };
  const modules: Record<string, unknown> = {
    react,
    "react-native": {
      StyleSheet: { create: (styles: unknown) => styles },
      Text: "Text",
      TouchableOpacity: "TouchableOpacity",
      View: "View",
      useWindowDimensions: () => ({ fontScale: 1 }),
    },
    "@/components/inline-error": { InlineError: "InlineError" },
    "@/common/hooks": { useThemeStyle: (fn: any) => fn({}) },
    "@/common/hooks/use-translations": {
      useTranslations: () => ({
        t: (key: string, params?: Record<string, unknown>) =>
          `${key}:${JSON.stringify(params ?? {})}`,
      }),
    },
    "@/common/rtl": { LEADING_TEXT_ALIGN: "left" },
    "@/common/theme": { amountStyle: {}, fontSizes: {}, fontWeights: {} },
    "./postings-utils": require("../postings-utils"),
  };
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => modules[id],
  });
  return exports.AmountReadingNote;
}

function find(node: unknown, type: string): Node[] {
  if (!node || typeof node !== "object") return [];
  const el = node as Node;
  return [
    ...(el.type === type ? [el] : []),
    ...(el.children ?? []).flatMap((child) => find(child, type)),
  ];
}

describe("AmountReadingNote", () => {
  const AmountReadingNote = loadNote();

  it("asks which amount the text means and books the one pressed", () => {
    const chosen: string[] = [];
    const tree = AmountReadingNote({
      typed: "1.250",
      readings: { grouped: "-1250", decimal: "-1.250" },
      recordedAs: null,
      onChoose: (value: string) => chosen.push(value),
    });
    const [question] = find(tree, "InlineError");
    expect(question?.props.message).toBe('amountAmbiguous:{"text":"1.250"}');
    const buttons = find(tree, "TouchableOpacity");
    expect(buttons.length).toBe(2);
    expect(buttons.map((b) => b.props.accessibilityRole)).toEqual([
      "button",
      "button",
    ]);
    // The group without a mark, the decimal with the comma that asked.
    expect(buttons.map((b) => find(b, "Text")[0]?.children.join(""))).toEqual([
      "1250",
      "1,250",
    ]);
    buttons[1]!.props.onPress();
    buttons[0]!.props.onPress();
    expect(chosen).toEqual(["-1.250", "-1250"]);
  });

  it("says what is booked once settled, and nothing when there is nothing to say", () => {
    const recorded = AmountReadingNote({
      typed: "1,250",
      readings: undefined,
      recordedAs: "1250",
      onChoose: () => undefined,
    });
    expect(find(recorded, "Text")[0]?.children.join("")).toBe(
      'amountRecordedAs:{"value":"1250"}',
    );
    expect(find(recorded, "TouchableOpacity").length).toBe(0);
    expect(
      AmountReadingNote({
        typed: "4,50",
        readings: undefined,
        recordedAs: null,
        onChoose: () => undefined,
      }),
    ).toBe(null);
  });
});
