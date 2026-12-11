import fs from "fs";
import path from "path";

/**
 * w7/013: the limit refusals wrote their number with a bare
 * `toLocaleString()`, which follows the device's locale, while every other
 * number follows the language chosen in Settings (`groupThousands`, w21/882).
 * A Russian app on an English device read "1,000" in the refusal and "1 000"
 * everywhere else. This guard fails on a reintroduced bare call; numbers go
 * through `number-utils.ts` and dates through `date-format.ts`.
 */
const roots = ["src", "app"].map((dir) =>
  path.join(__dirname, "..", "..", dir),
);

const DEVICE_LOCALE = /\.toLocale(?:Date|Time)?String\(\s*\)/;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" || entry.name === "generated-graphql"
        ? []
        : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("numbers and dates the app writes", () => {
  it("never take the device's locale", () => {
    const appDir = path.join(__dirname, "..", "..");
    const offenders = roots.flatMap(sourceFiles).flatMap((file) =>
      fs
        .readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, i) =>
          DEVICE_LOCALE.test(line)
            ? [`${path.relative(appDir, file)}:${i + 1}`]
            : [],
        ),
    );
    expect(offenders.join(", ")).toBe("");
  });

  it("catches the call it guards against, and lets a named locale by", () => {
    expect(DEVICE_LOCALE.test("limit: detail.limit.toLocaleString(),")).toBe(
      true,
    );
    expect(DEVICE_LOCALE.test("date.toLocaleDateString()")).toBe(true);
    expect(DEVICE_LOCALE.test('value.toLocaleString("en-US", { style })')).toBe(
      false,
    );
  });
});
