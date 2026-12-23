import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w23-routine/463: a link to another ledger's form opens the form before that
 * ledger is selected, and the page is no longer opened a second time after. The
 * form has to start over by itself: Open Account takes its currency as it
 * opens, so it kept the first ledger's. Renders each form's screen with React
 * stubbed and reads the identity it gives the form.
 */
let ledger: string;

/** Stands in for every module the form itself needs, none of which it runs. */
const anything: unknown = new Proxy(function () {}, {
  get: (_, name) => (name === Symbol.toPrimitive ? () => "" : anything),
  apply: () => anything,
});

function formKey(file: string, screen: string): unknown {
  const exports: Record<string, any> = {};
  const createElement = (_: unknown, props: any, child?: any) => ({
    key: props?.key,
    child,
  });
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "..", "screens", file), "utf8"),
      {
        compilerOptions: {
          module: ts.ModuleKind.CommonJS,
          jsx: ts.JsxEmit.React,
        },
      },
    ).outputText,
    {
      exports,
      React: { createElement },
      require: (id: string) => {
        if (id === "react") return { memo: (component: unknown) => component };
        if (id === "@apollo/client") {
          return { useReactiveVar: (read: () => unknown) => read() };
        }
        if (id === "@/common/vars") return { ledgerVar: () => ledger };
        return anything;
      },
    },
  );
  return exports[screen]({}).child.key;
}

describe("a form a ledger link can open", () => {
  for (const [name, file, screen] of [
    ["Open Account", "open-account-screen/index.tsx", "OpenAccountScreen"],
    [
      "New Transaction",
      "multi-postings-transaction/multi-postings-transaction-screen.tsx",
      "MultiPostingsTransactionScreen",
    ],
  ]) {
    it(`${name} starts over when the ledger changes under it, and only then`, () => {
      const keyOn = (id: string) => {
        ledger = id;
        return formKey(file, screen);
      };
      const books = keyOn("alice/books");
      expect(keyOn("alice/books")).toBe(books);
      expect(keyOn("bob/taxes") === books).toBe(false);
    });
  }
});
