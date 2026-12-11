import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * Guardrail: path-like names give way from the front or the middle, not the
 * end, and read left-to-right (root before leaf) in every layout direction.
 * A single tail-truncating Text cut the account leaf, the part that identifies
 * the account, while keeping a shared parent path in full; omitting
 * `direction: "ltr"` on `accountName` let Yoga mirror the sibling Texts in
 * Persian RTL (`CheckingAssets:Bank:`, w23-routine/279).
 */
const SCREENS = path.join(__dirname, "..", "..");
const read = (file: string) =>
  fs.readFileSync(path.join(SCREENS, file), "utf8");

function loadPickerStyles(isRtl: boolean) {
  const source = read("account-picker-screen/account-picker-screen.tsx");
  const transpiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      jsx: ts.JsxEmit.React,
    },
  }).outputText;

  const stub: any = new Proxy(function () {}, {
    get: (_target, key) =>
      key === "__esModule" ? true : key === "default" ? stub : stub,
    apply: () => stub,
  });
  const exports: Record<string, any> = {};
  vm.runInNewContext(`${transpiled}\nexports.getStyles = getStyles;`, {
    exports,
    require(id: string) {
      if (id === "react-native") {
        return { StyleSheet: { create: (s: unknown) => s, hairlineWidth: 1 } };
      }
      if (id === "@/common/rtl") {
        return {
          LEADING_TEXT_ALIGN: "left",
          directionalIcon: (name: string) => name,
          isRtlLayout: () => isRtl,
        };
      }
      if (id === "@/common/theme") {
        return {
          fontSizes: { sm: 12, md: 14, xl: 18 },
          fontWeights: { medium: "500" },
          gutter: 16,
          rowPaddingVertical: 12,
          sectionHeaderPaddingVertical: 8,
          space: { xs: 4, sm: 8, md: 12, xl: 24 },
        };
      }
      if (id === "@/common/content-column") {
        return { contentColumn: {} };
      }
      return stub;
    },
  });
  return exports.getStyles({});
}

describe("account and file name truncation", () => {
  it("lays the picker row out as a shrinking parent path beside a whole leaf", () => {
    const source = read("account-picker-screen/account-picker-screen.tsx");
    const row = source.slice(
      source.indexOf("const AccountRow = memo("),
      source.indexOf("function AccountPickerScreenComponent("),
    );
    expect(
      row.includes(
        '<Text style={styles.parentPath} numberOfLines={1} ellipsizeMode="head">',
      ),
    ).toBe(true);
    expect(row.includes("<Text style={styles.leaf} numberOfLines={1}>")).toBe(
      true,
    );
    expect(/parentPath: \{\s*flexShrink: 1,/u.test(source)).toBe(true);
    expect(/leaf: \{\s*flexShrink: 0,/u.test(source)).toBe(true);
  });

  it("pins accountName left-to-right and aligns it to the leading edge in both LTR and RTL", () => {
    const ltr = loadPickerStyles(false);
    expect(ltr.accountName.flexDirection).toBe("row");
    expect(ltr.accountName.direction).toBe("ltr");
    expect(ltr.accountName.justifyContent).toBe("flex-start");
    expect(ltr.listItem.gap > 0).toBe(true);

    const rtl = loadPickerStyles(true);
    expect(rtl.accountName.flexDirection).toBe("row");
    expect(rtl.accountName.direction).toBe("ltr");
    expect(rtl.accountName.justifyContent).toBe("flex-end");
    expect(rtl.listItem.gap > 0).toBe(true);
  });

  it("keeps a head-cut parent path flush against its leaf in both LTR and RTL", () => {
    // iOS draws a head-cut path narrower than its shrunk box. Aligned to the
    // leading edge, the slack sat between the colon and the leaf and read as
    // "…Travel: Japan" (w23-routine/349); trailing puts it before the
    // ellipsis. Inside `accountName`'s pinned LTR, "right" is the physical
    // right, next to the leaf, in an RTL layout too.
    for (const isRtl of [false, true]) {
      const styles = loadPickerStyles(isRtl);
      expect(styles.parentPath.textAlign).toBe("right");
      expect(styles.accountName.direction).toBe("ltr");
    }
  });

  it("keeps both ends of a commit's file path", () => {
    const source = read("commit-detail-screen/commit-detail-screen.tsx");
    const start = source.indexOf("style={styles.fileName}");
    expect(
      source
        .slice(start, source.indexOf(">", start))
        .includes('ellipsizeMode="middle"'),
    ).toBe(true);
  });
});
