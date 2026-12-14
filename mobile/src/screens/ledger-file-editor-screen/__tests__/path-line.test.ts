import fs from "fs";
import path from "path";
import { isolatePath } from "../../../common/bidi";
import { editorPathLine } from "../utils";

// w21/590: the header shows the file name only, so `books/2025/jan.bean` and
// `books/2026/jan.bean` looked the same before saving.
describe("the editor's path line", () => {
  it("tells two same-named files apart", () => {
    expect(editorPathLine("books/2025/jan.bean")).toBe("books/2025/jan.bean");
    expect(editorPathLine("books/2026/jan.bean")).not.toBe(
      editorPathLine("books/2025/jan.bean"),
    );
  });

  it("is absent for a short root name, which the header shows whole", () => {
    expect(editorPathLine("main.bean")).toBe(null);
    expect(editorPathLine("بانک.bean")).toBe(null);
    expect(editorPathLine("income-expenses.bean")).toBe(null);
    expect(editorPathLine("账本.bean")).toBe(null);
  });

  // w23-routine/428: the header cut `qa-20261213-mqa2011-b.bean` to
  // `qa-20261213-mqa2011-b.be…`, and nothing else showed the whole name.
  it("shows a root name longer than the header holds", () => {
    expect(editorPathLine("qa-20261213-mqa2011-b.bean")).toBe(
      "qa-20261213-mqa2011-b.bean",
    );
    expect(editorPathLine("checking-statements-2025.bean")).toBe(
      "checking-statements-2025.bean",
    );
    expect(editorPathLine("checking-statements-2026.bean")).not.toBe(
      editorPathLine("checking-statements-2025.bean"),
    );
    // Han letters are about two cells wide: nine and `.bean` fill 23 cells.
    expect(editorPathLine("招商银行信用卡账单.bean")).toBe(
      "招商银行信用卡账单.bean",
    );
    const rtl = "بانک-ملی-حساب-جاری-2026.bean";
    expect(editorPathLine(rtl)).toBe(isolatePath(rtl));
  });

  // w23-routine/307: raw `qa-20261208/بانک/2026.bean` let `/` and `2026` join
  // the Arabic-script run in CoreText, drawing `qa-20261208/2026/بانک.bean`.
  it("isolates nested paths with Persian/Arabic segments root-first", () => {
    const dated = "qa-20261208/بانک/2026.bean";
    const multiRtl = "qa-20261208/بانک/ملی/notes.bean";
    expect(editorPathLine(dated)).toBe(isolatePath(dated));
    expect(editorPathLine(dated)).not.toBe(dated);
    expect(editorPathLine(multiRtl)).toBe(isolatePath(multiRtl));
    expect(editorPathLine(multiRtl)?.replace(/[⁦⁨⁩]/g, "")).toBe(multiRtl);
  });

  it("is drawn under the header, truncated in the middle", () => {
    const screen = fs
      .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(
      screen.includes(
        "{editorPathLine(path)?(<Textkey={`path-${fontScale}`}test" +
          'ID="ledger-editor-path"style={styles.pathLine}numberOfLines={1}ellipsizeMode="middle">',
      ),
    ).toBe(true);
  });
});
