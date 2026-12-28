import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/461: a ledger link to Budget could close the iOS app (SIGABRT).
 * When a page's slide ends, react-native-screens loops over the header's items
 * to report where each one is. With Expo Router's synchronous updates a report
 * also mounts whatever React has waiting, so a header button added or removed
 * just then changed the list being looped over. The `expo-router` option in
 * app.json turns synchronous updates off.
 */
const PKG = path.join(__dirname, "..", "..");
const MODULES = path.join(PKG, "node_modules");

const app = JSON.parse(fs.readFileSync(path.join(PKG, "app.json"), "utf8"))
  .expo as { plugins: (string | [string, unknown])[] };

function run(file: string, modules: Record<string, unknown> = {}) {
  const exports: Record<string, any> = {};
  const source = ts.transpileModule(
    fs.readFileSync(path.join(MODULES, file), "utf8"),
    { compilerOptions: { module: ts.ModuleKind.CommonJS } },
  ).outputText;
  vm.runInNewContext(source, {
    exports,
    require: (name: string) => {
      if (name in modules) return modules[name];
      throw new Error(`${file} requires ${name}`);
    },
    console,
  });
  return exports;
}

describe("header items while the header lays out", () => {
  it("never mounts pending header changes from inside the layout", () => {
    const plugin = app.plugins.find((p) => [p].flat()[0] === "expo-router");
    // What a build embeds for Expo Router to read at startup.
    const withRouter = require(
      path.join(MODULES, "expo-router", "plugin", "build", "withRouter.js"),
    ).default;
    const expoConfig = withRouter(
      { name: "Beancount", slug: "beancount" },
      Array.isArray(plugin) ? plugin[1] : undefined,
    );
    const { featureFlags } = run("react-native-screens/src/flags.ts");
    run("expo-router/build/screensFeatureFlags.js", {
      "expo-constants": { default: { expoConfig }, __esModule: true },
      "react-native-screens": { featureFlags },
    }).initScreensFeatureFlags();

    expect(featureFlags.experiment.synchronousHeaderSubviewUpdatesEnabled).toBe(
      false,
    );
  });
});
