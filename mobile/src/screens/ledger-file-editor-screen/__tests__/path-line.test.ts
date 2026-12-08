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

  it("is absent for a file at the root, where the name says it all", () => {
    expect(editorPathLine("main.bean")).toBe(null);
    expect(editorPathLine("بانک.bean")).toBe(null);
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
