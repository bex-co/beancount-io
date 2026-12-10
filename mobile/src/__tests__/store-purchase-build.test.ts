import fs from "fs";
import path from "path";

/**
 * w7/m8/t001: the build carries `expo-iap` and Play's billing permission, the
 * Android build that lets Play Console create subscriptions goes to the
 * internal testing track rather than the release, and the sandbox harness is
 * reachable in development builds only.
 */
const PKG = path.join(__dirname, "..", "..");
const read = (file: string) => fs.readFileSync(path.join(PKG, file), "utf8");

const app = JSON.parse(read("app.json")).expo as {
  android: { permissions?: string[] };
  plugins: (string | [string, unknown])[];
};
const eas = JSON.parse(read("eas.json")) as {
  submit: Record<string, { android?: { track?: string } }>;
};

const HARNESS_ROUTE = "app/(app)/store-purchase-harness.tsx";
const HARNESS_DIR = "src/screens/store-purchase-harness-screen";

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === "__tests__" ? [] : sourceFiles(full);
    }
    return /\.tsx?$/.test(entry.name) ? [full] : [];
  });
}

describe("store purchase build", () => {
  it("configures expo-iap and declares Play's billing permission", () => {
    expect(
      app.plugins.some((p) => (Array.isArray(p) ? p[0] : p) === "expo-iap"),
    ).toBe(true);
    expect(
      (app.android.permissions ?? []).includes("com.android.vending.BILLING"),
    ).toBe(true);
  });

  it("submits the internal build to the internal testing track only", () => {
    expect(eas.submit.internal?.android?.track).toBe("internal");
    expect(eas.submit.production?.android?.track).toBe("production");
  });
});

describe("the store purchase harness", () => {
  it("redirects away in a release build", () => {
    const route = read(HARNESS_ROUTE);
    expect(/if \(!__DEV__\) return <Redirect /.test(route)).toBe(true);
  });

  it("has no entry point outside its own route", () => {
    const linking = ["src", "app"]
      .flatMap((dir) => sourceFiles(path.join(PKG, dir)))
      .map((file) => path.relative(PKG, file).split(path.sep).join("/"))
      .filter(
        (file) =>
          file !== HARNESS_ROUTE &&
          /store-purchase-harness(?!-screen)/.test(read(file)),
      );
    expect(linking).toEqual([]);
  });

  it("never logs", () => {
    const logging = sourceFiles(path.join(PKG, HARNESS_DIR)).filter((file) =>
      /\bconsole\./.test(fs.readFileSync(file, "utf8")),
    );
    expect(logging).toEqual([]);
  });
});
