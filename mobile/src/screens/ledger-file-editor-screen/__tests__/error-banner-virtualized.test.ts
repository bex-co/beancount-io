import fs from "fs";
import path from "path";

// w23-routine/408: expanding the editor's error banner mounted a row for every
// error of the file at once. A bad import can leave thousands on one file:
// 2,240 took 2.7 s and 5,600 never drew. The list is virtualized instead, so
// it mounts only the rows near its box and keeps every error a scroll away.
// `live-font-scale-remeasure.test.ts` renders the banner over 5,000 errors.
describe("the file editor's error list", () => {
  const compact = fs
    .readFileSync(path.join(__dirname, "..", "index.tsx"), "utf8")
    .replace(/\s+/g, "");
  const banner = compact.slice(
    compact.indexOf("functionErrorBanner("),
    compact.indexOf("//───Mainscreen"),
  );

  it("is a virtualized list over every error of the file", () => {
    expect(banner.length > 0).toBe(true);
    expect(banner.includes('<FlatListtestID="ledger-editor-error-list"')).toBe(
      true,
    );
    expect(banner.includes("data={errors}")).toBe(true);
  });

  it("never mounts one row per error", () => {
    expect(compact.includes("errors.map(")).toBe(false);
    expect(banner.includes("<ScrollView")).toBe(false);
    expect(banner.includes("disableVirtualization")).toBe(false);
    expect(/initialNumToRender=\{errors/.test(banner)).toBe(false);
    expect(/windowSize=\{errors/.test(banner)).toBe(false);
  });
});
