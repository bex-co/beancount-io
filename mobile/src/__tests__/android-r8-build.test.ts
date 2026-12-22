import fs from "fs";
import path from "path";
import zlib from "zlib";

/**
 * Google Play requires apps with over 10 MB of DEX to reach 25% obfuscation,
 * optimization and shrinking from 2027-02-15. Release builds meet it only
 * with R8 on and with the optimizing default rules, which the local config
 * plugin swaps into the build.gradle that Expo's template generates.
 */
const PKG = path.join(__dirname, "..", "..");
const PLUGIN = "./plugins/with-android-optimized-r8.js";

const app = JSON.parse(fs.readFileSync(path.join(PKG, "app.json"), "utf8"))
  .expo as { plugins: (string | [string, unknown])[] };
const {
  DEFAULT_RULES,
  OPTIMIZING_RULES,
  useOptimizingRules,
}: {
  DEFAULT_RULES: string;
  OPTIMIZING_RULES: string;
  useOptimizingRules: (buildGradle: string) => string;
} = require(path.join(PKG, PLUGIN));

/** Reads one file out of the gzipped tarball Expo prebuilds from. */
function readFromTarball(tarball: string, name: string): string {
  const tar = zlib.gunzipSync(fs.readFileSync(tarball));
  for (let offset = 0; offset + 512 <= tar.length;) {
    const entry = tar
      .toString("utf8", offset, offset + 100)
      .replace(/\0.*$/s, "");
    const size = parseInt(tar.toString("utf8", offset + 124, offset + 136), 8);
    if (!entry) break;
    if (entry === name) {
      return tar.toString("utf8", offset + 512, offset + 512 + size);
    }
    offset += 512 + Math.ceil(size / 512) * 512;
  }
  throw new Error(`${name} is not in ${tarball}`);
}

describe("Android release R8", () => {
  it("minifies release builds", () => {
    const buildProperties = app.plugins.find(
      (p) => Array.isArray(p) && p[0] === "expo-build-properties",
    ) as [string, { android: { enableMinifyInReleaseBuilds?: boolean } }];
    expect(buildProperties[1].android.enableMinifyInReleaseBuilds).toBe(true);
  });

  it("registers the plugin that turns R8 optimization on", () => {
    expect(app.plugins.includes(PLUGIN)).toBe(true);
  });

  it("swaps the default rules for the optimizing ones, once", () => {
    const template = `proguardFiles ${DEFAULT_RULES}, "proguard-rules.pro"`;
    const optimized = useOptimizingRules(template);
    expect(optimized).toBe(
      `proguardFiles ${OPTIMIZING_RULES}, "proguard-rules.pro"`,
    );
    expect(useOptimizingRules(optimized)).toBe(optimized);
  });

  it("refuses a build.gradle it does not recognise", () => {
    expect(() => useOptimizingRules("proguardFiles 'custom.txt'")).toThrow(
      /^with-android-optimized-r8: /,
    );
  });

  it("matches the build.gradle in the installed Expo template", () => {
    const buildGradle = readFromTarball(
      path.join(PKG, "node_modules", "expo", "template.tgz"),
      "package/android/app/build.gradle",
    );
    expect(useOptimizingRules(buildGradle).includes(OPTIMIZING_RULES)).toBe(
      true,
    );
  });
});
