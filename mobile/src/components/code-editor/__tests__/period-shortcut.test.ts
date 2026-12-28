import fs from "fs";
import path from "path";
import { type InputChange, undoPeriodShortcut } from "../period-shortcut";

/**
 * w23-routine/448: iOS's "." shortcut turned the two spaces typed between an
 * account and its amount into ". ". On the iPhone simulator the second space
 * arrives as two inputs: the first space replaced by "." (the cursor stays
 * after it), then the second space inserted.
 */

/** One typed input on `text` with the cursor at `cursor`, as the editor applies it. */
function type(text: string, cursor: number | null, change: InputChange) {
  const applied =
    undoPeriodShortcut((from, to) => text.slice(from, to), cursor, [change]) ??
    change;
  return (
    text.slice(0, applied.from) + applied.inserted + text.slice(applied.to)
  );
}

/** Keys typed one by one at the end of `text`, each a plain insert. */
function typeKeys(text: string, keys: string) {
  let out = text;
  for (const key of keys) {
    out = type(out, out.length, {
      from: out.length,
      to: out.length,
      inserted: key,
    });
  }
  return out;
}

/** The shortcut's second space after `text`, which ends in a typed space. */
function shortcutSpace(text: string) {
  const end = text.length;
  const replaced = type(text, end, { from: end - 1, to: end, inserted: "." });
  return type(replaced, end, { from: end, to: end, inserted: " " });
}

describe("undoPeriodShortcut", () => {
  it("keeps two typed spaces between an account and its amount", () => {
    const line = shortcutSpace("  Assets:Cash ");
    expect(line).toBe("  Assets:Cash  ");
    expect(typeKeys(line, "-10.05 USD")).toBe("  Assets:Cash  -10.05 USD");
    expect(shortcutSpace("  Expenses:Food:Groceries ")).toBe(
      "  Expenses:Food:Groceries  ",
    );
  });

  it("keeps them when the shortcut sends its period and space as one change", () => {
    expect(
      type("  Assets:Cash ", 14, { from: 13, to: 14, inserted: ". " }),
    ).toBe("  Assets:Cash  ");
  });

  it("returns the change to make in place of the shortcut's", () => {
    expect(
      undoPeriodShortcut((from, to) => "Cash ".slice(from, to), 5, [
        { from: 4, to: 5, inserted: "." },
      ]),
    ).toEqual({ from: 4, to: 5, inserted: " " });
  });

  it("leaves a period typed on its own key", () => {
    expect(typeKeys("  Assets:Cash", ". ")).toBe("  Assets:Cash. ");
    expect(typeKeys("Paid ", ".")).toBe("Paid .");
  });

  it("leaves a typed period that replaces a selected space", () => {
    expect(type("ab cd", null, { from: 2, to: 3, inserted: "." })).toBe(
      "ab.cd",
    );
  });

  it("leaves a pasted or inserted `a. b`", () => {
    expect(type("x ", 2, { from: 2, to: 2, inserted: "a. b" })).toBe("x a. b");
  });

  it("leaves a replacement that is not of the space before the cursor", () => {
    // The cursor is elsewhere.
    expect(type("ab  cd", 6, { from: 2, to: 3, inserted: "." })).toBe("ab. cd");
    // The replaced text is not a space.
    expect(type("abc", 3, { from: 2, to: 3, inserted: "." })).toBe("ab.");
    // A space after a space or at the start of the text.
    expect(type("a  ", 3, { from: 2, to: 3, inserted: "." })).toBe("a .");
    expect(type(" ", 1, { from: 0, to: 1, inserted: "." })).toBe(".");
    expect(type("a\n ", 3, { from: 2, to: 3, inserted: "." })).toBe("a\n.");
  });

  it("leaves input made of more than one change", () => {
    expect(
      undoPeriodShortcut((from, to) => "a b ".slice(from, to), 4, [
        { from: 1, to: 2, inserted: "." },
        { from: 3, to: 4, inserted: "." },
      ]),
    ).toBe(null);
  });
});

/**
 * The editor is a DOM component on ESM-only CodeMirror packages the unit
 * runner cannot load, so the wiring is read from its source.
 */
describe("code editor period shortcut wiring", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "code-editor.tsx"),
    "utf8",
  );
  const compact = source.replace(/\s+/gu, "");

  it("filters typed input in Beancount documents only", () => {
    const start = source.indexOf("const beancountLanguage: Extension = [");
    const language = source.slice(start, source.indexOf("];", start));
    expect(start === -1).toBe(false);
    expect(/^\s*keepTypedSpaces,$/mu.test(language)).toBe(true);
    expect(compact.split("keepTypedSpaces").length - 1).toBe(2);
    expect(
      compact.includes(
        'constkeepTypedSpaces=EditorState.transactionFilter.of((tr)=>{if(!tr.docChanged||!tr.isUserEvent("input.type"))returntr;',
      ),
    ).toBe(true);
    expect(compact.includes("undoPeriodShortcut(")).toBe(true);
  });
});
