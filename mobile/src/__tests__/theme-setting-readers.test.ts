import fs from "fs";
import path from "path";

/**
 * `themeVar` holds the user's theme *setting*, which can be "system". Code
 * that compares it to "dark" draws the light theme for everyone on the system
 * setting. Only the provider resolves it, and only Settings writes it.
 */

const SRC_ROOT = path.join(__dirname, "..");
const PKG_ROOT = path.join(SRC_ROOT, "..");

const READERS: Record<string, string> = {
  "src/common/vars/theme.ts": "declares it",
  "src/common/providers/theme-provider/theme-provider.tsx":
    "resolves the setting into the effective theme",
  "src/screens/setting/main-content.tsx": "the theme picker writes it",
};

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) &&
      !/\.(test|spec)\.tsx?$/.test(entry.name)
      ? [full]
      : [];
  });
}

describe("themeVar stays behind the theme provider", () => {
  const readers = [SRC_ROOT, path.join(PKG_ROOT, "app")]
    .flatMap(sourceFiles)
    .filter((file) =>
      /\bthemeVar\b/.test(
        fs
          .readFileSync(file, "utf8")
          .replace(/\/\*[\s\S]*?\*\//g, "")
          .replace(/\/\/.*$/gm, ""),
      ),
    )
    .map((file) => path.relative(PKG_ROOT, file).split(path.sep).join("/"));

  it("only the provider and Settings read themeVar", () => {
    const extra = readers.filter((file) => !(file in READERS));
    if (extra.length > 0) {
      throw new Error(
        "Read the effective theme with useTheme() (@/common/theme): its " +
          '`name` and `colorTheme` already resolve "system". themeVar holds ' +
          'the setting, which can be "system", so never compare it to ' +
          '"dark". Check new screens and their loading skeletons in both ' +
          `light and dark.\n  ${extra.join("\n  ")}`,
      );
    }
  });

  it("each listed reader still reads it", () => {
    expect(
      Object.keys(READERS).filter((file) => !readers.includes(file)),
    ).toEqual([]);
  });
});
