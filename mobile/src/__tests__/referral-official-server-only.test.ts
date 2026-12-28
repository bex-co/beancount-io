import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { isOfficialServerUrl } from "../common/server-url-validation";

// w21/916: on a self-hosted server Settings still offered Invite Friends, which
// shares the hosted service's sign-up link carrying the local user's id.
describe("Invite Friends", () => {
  const read = (...parts: string[]) =>
    fs
      .readFileSync(path.join(__dirname, "..", "..", ...parts), "utf8")
      .replace(/\s+/g, "");

  it("tells the hosted service from a self-hosted one", () => {
    expect(isOfficialServerUrl("https://beancount.io")).toBe(true);
    expect(isOfficialServerUrl("https://ledger.example.com")).toBe(false);
  });

  it("is left out of Settings, and the route redirects, unless the server is the hosted one", () => {
    expect(
      read(
        "src",
        "screens",
        "referral-screen",
        "components",
        "invite-section.tsx",
      ).includes("if(!isOfficialServerUrl(getServerUrl()))returnnull;"),
    ).toBe(true);
    const route = read("app", "(app)", "referral.tsx");
    expect(
      route.includes(
        'if(!isOfficialServerUrl(getServerUrl())){return<Redirecthref="/(app)/(tabs)"/>;}',
      ),
    ).toBe(true);
  });
});

describe("Plan", () => {
  /** What the route renders while the app points at `serverUrl`. */
  const renderRoute = (serverUrl: string) => {
    const file = path.join(__dirname, "..", "..", "app", "(app)", "plan.tsx");
    const { outputText } = ts.transpileModule(fs.readFileSync(file, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.React,
        esModuleInterop: true,
      },
    });
    const modules: Record<string, unknown> = {
      react: {},
      "expo-router": { Redirect: "Redirect", Stack: { Screen: "Screen" } },
      "@apollo/client": { useReactiveVar: () => null },
      "@/translations": { i18n: { t: (key: string) => key } },
      "@/common/server-url-validation": { isOfficialServerUrl },
      "@/common/vars/server-url": {
        getServerUrl: () => serverUrl,
        serverUrlOverrideVar: () => null,
      },
      "@/screens/plan-screen/plan-screen": { PlanScreen: "PlanScreen" },
    };
    const rendered: { type: unknown; href?: string }[] = [];
    const exports: { default?: () => unknown } = {};
    vm.runInNewContext(outputText, {
      exports,
      React: {
        Fragment: "Fragment",
        createElement: (type: unknown, props: { href?: string } | null) => {
          rendered.push({ type, href: props?.href });
          return null;
        },
      },
      require: (id: string) => {
        if (!(id in modules)) throw new Error(`Unexpected import ${id}`);
        return modules[id];
      },
    });
    exports.default?.();
    return rendered;
  };

  it("opens on the hosted service", () => {
    const types = renderRoute("https://beancount.io/").map(({ type }) => type);
    expect(types.includes("PlanScreen")).toBe(true);
    expect(types.includes("Redirect")).toBe(false);
  });

  it("redirects to the tabs on a self-hosted server", () => {
    expect(renderRoute("https://ledger.example.com/")).toEqual([
      { type: "Redirect", href: "/(app)/(tabs)" },
    ]);
  });
});
