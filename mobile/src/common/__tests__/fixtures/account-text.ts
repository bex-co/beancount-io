import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import * as accountUtil from "../../account-util";

/** What `breakableAccount` adds to an account: line breaks and word joiners. */
const ADDED = /[\u200b\u2060]/;

type CreateElement = (type: unknown, props: any, ...children: unknown[]) => any;

const source = ts.transpileModule(
  fs.readFileSync(
    path.join(
      __dirname,
      "..",
      "..",
      "..",
      "components",
      "account-text",
      "index.tsx",
    ),
    "utf8",
  ),
  {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  },
).outputText;

/**
 * The real `AccountText`, run against a test's own React stand-in, as the
 * module a screen imports from `@/components/account-text`. A test that
 * renders the component in place (`withAccountText`, or `expand` in
 * `loadScreen`) sees the Text it draws: the caller's key, style and line
 * limits, the drawn breaks and the plain label.
 */
export function loadAccountText(react: { createElement: CreateElement }): {
  AccountText: (props: Record<string, unknown>) => any;
} {
  const exports: Record<string, any> = {};
  vm.runInNewContext(source, {
    exports,
    React: react,
    require: (id: string) => {
      if (id === "react-native") return { Text: "Text" };
      if (id === "@/common/account-util") return accountUtil;
      throw new Error(`account-text imports ${id}`);
    },
  });
  return exports as { AccountText: (props: Record<string, unknown>) => any };
}

/**
 * A test's `createElement` that renders `AccountText` in place, so the tree
 * holds the Text it draws where the screen wrote `<AccountText …/>`.
 */
export function withAccountText(createElement: CreateElement): {
  createElement: CreateElement;
  module: { AccountText: (props: Record<string, unknown>) => any };
} {
  const expanding: CreateElement = (type, props, ...children) =>
    type === module.AccountText
      ? module.AccountText({ ...(props ?? {}) })
      : createElement(type, props, ...children);
  const module = loadAccountText({ createElement: expanding });
  return { createElement: expanding, module };
}

type Element = {
  type?: unknown;
  props?: Record<string, any>;
  children?: unknown[];
};

const textOf = (node: unknown): string =>
  typeof node === "string"
    ? node
    : node && typeof node === "object"
      ? ((node as Element).children ?? []).map(textOf).join("")
      : "";

/**
 * Every place in a rendered tree where assistive tech would get the zero-width
 * breaks or joiners: a label, a value or an announcement holding one, or a Text
 * that draws them with no label of its own (iOS then reads the drawn string).
 * An accessible ancestor's own label covers the Texts under it. Empty when the
 * tree reads plain (w23-routine/414).
 */
export function brokenLabels(tree: unknown, covered = false): string[] {
  if (Array.isArray(tree)) return tree.flatMap((n) => brokenLabels(n, covered));
  if (!tree || typeof tree !== "object") return [];
  const node = tree as Element;
  const props = node.props ?? {};
  const found: string[] = [];
  for (const spoken of [
    props.accessibilityLabel,
    props.accessibilityValue?.text,
  ]) {
    if (typeof spoken === "string" && ADDED.test(spoken)) {
      found.push(`label: ${spoken}`);
    }
  }
  // A Text reads its own label; a View only when it is an element itself.
  const element =
    node.type === "Text" ||
    props.accessible === true ||
    (typeof node.type === "string" && /Touchable|Pressable/.test(node.type));
  const labelled =
    covered || (element && typeof props.accessibilityLabel === "string");
  if (node.type === "Text" && !labelled && ADDED.test(textOf(node))) {
    found.push(`drawn, unlabelled: ${textOf(node)}`);
  }
  return found.concat(
    (node.children ?? []).flatMap((child) => brokenLabels(child, labelled)),
  );
}

/** The drawn text of an element, its Text children joined. */
export { textOf as drawnText };
