import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";
import { loadAccountText } from "./account-text";

export type Node = {
  type: unknown;
  props: Record<string, any>;
  children: unknown[];
};

/** Answers an import the test does not name: callable, and every property is itself. */
const stub: any = new Proxy(function () {}, {
  get: (_target, key) => (key === "__esModule" ? true : stub),
  apply: () => stub,
});

const SRC = path.join(__dirname, "..", "..", "..");

/**
 * Runs a screen's own source with React's hooks replaced, so a test can render
 * the component, read the elements it returns and call their handlers. The
 * screens need the native runtime, which the unit runner lacks.
 *
 * State and refs persist across renders in call order, as React keeps them.
 * Effects run only with `effects`: after a render that changed one of their
 * deps, without cleanups; render again to see the state they set. `modules`
 * answers imports by specifier, `real` names the pure modules loaded for real
 * (`@/` from `src/`, the rest from the screen's folder), and anything else is
 * `stub`. Components named in `expand` (a screen's own rows, react-hook-form's
 * `Controller`) render in place, so the elements they return are searched too.
 * `AccountText` is always the real one, rendered in place: the tree holds the
 * Text it draws.
 */
export function loadScreen(options: {
  /** The screen's file, from `src/`. */
  file: string;
  /** The component to render, exported or not. */
  component: string;
  modules: Record<string, unknown>;
  real?: readonly string[];
  expand?: readonly string[];
  effects?: boolean;
}) {
  const file = path.join(SRC, options.file);
  const dir = path.dirname(file);
  const states: unknown[] = [];
  const refs: { current: unknown }[] = [];
  const effectDeps: (readonly unknown[] | undefined)[] = [];
  let pending: (() => void)[] = [];
  let stateAt = 0;
  let refAt = 0;
  let effectAt = 0;

  const react: Record<string, unknown> = {
    Fragment: "Fragment",
    createElement: (type: unknown, props: any, ...children: unknown[]) => {
      const flat = children
        .flat()
        .filter((child) => child != null && child !== false);
      if (type === accountText.AccountText) {
        return accountText.AccountText({ ...props });
      }
      if (
        typeof type === "function" &&
        options.expand?.includes((type as { name: string }).name)
      ) {
        return (type as (p: object) => unknown)({
          ...props,
          children: flat,
        });
      }
      return { type, props: props ?? {}, children: flat };
    },
    useState: (initial: unknown) => {
      const at = stateAt++;
      if (!(at in states)) {
        states[at] = typeof initial === "function" ? initial() : initial;
      }
      return [
        states[at],
        (next: unknown) => {
          states[at] = typeof next === "function" ? next(states[at]) : next;
        },
      ];
    },
    useRef: (initial: unknown) => {
      const at = refAt++;
      refs[at] ??= { current: initial };
      return refs[at];
    },
    useMemo: (fn: () => unknown) => fn(),
    useCallback: (fn: unknown) => fn,
    useEffect: (effect: () => void, deps?: readonly unknown[]) => {
      if (!options.effects) return;
      const at = effectAt++;
      const before = effectDeps[at];
      effectDeps[at] = deps;
      if (!before || !deps || deps.some((dep, i) => !Object.is(dep, before[i])))
        pending.push(effect);
    },
    memo: (component: unknown) => component,
  };
  react.default = react;
  const accountText = loadAccountText(
    react as Parameters<typeof loadAccountText>[0],
  );

  const compiled = ts.transpileModule(fs.readFileSync(file, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.React },
  }).outputText;
  // The screen's exports, `__screen` among them.
  const loaded: Record<string, any> = {};
  vm.runInNewContext(`${compiled}\nexports.__screen = ${options.component};`, {
    exports: loaded,
    React: react,
    require: (id: string) => {
      if (options.real?.includes(id)) {
        return require(
          id.startsWith("@/")
            ? path.join(SRC, id.slice(2))
            : path.join(dir, id),
        );
      }
      if (id === "react") return react;
      if (id in options.modules) return options.modules[id];
      return id === "@/components/account-text" ? accountText : stub;
    },
  });

  let tree: unknown;
  /** Every element `match` accepts, in the last render or under `root`. */
  const findAll = (
    match: (node: Node) => boolean,
    root: unknown = tree,
  ): Node[] => {
    const found: Node[] = [];
    const walk = (node: unknown) => {
      if (!node || typeof node !== "object") return;
      if (Array.isArray(node)) {
        node.forEach(walk);
        return;
      }
      const el = node as Node;
      if (match(el)) found.push(el);
      (el.children ?? []).forEach(walk);
    };
    walk(root);
    return found;
  };

  return {
    /** Renders afresh, keeping state, and returns the element tree. */
    render: (props: Record<string, unknown> = {}) => {
      stateAt = 0;
      refAt = 0;
      effectAt = 0;
      pending = [];
      tree = loaded.__screen(props);
      pending.forEach((effect) => effect());
      return tree;
    },
    findAll,
    /** The first element `match` accepts, in the last render or under `root`. */
    find: (match: (node: Node) => boolean, root?: unknown): Node => {
      const [found] = findAll(match, root ?? tree);
      if (!found) throw new Error("element not rendered");
      return found;
    },
  };
}

/**
 * A write hook's stand-in that runs as the app's do: `writing` is set from the
 * call until the test settles it with `settle(result)` or `fail(error)`, and
 * cleared after.
 */
export function heldWrite<Result>() {
  const write = {
    writing: false,
    settle: (_result: Result) => {},
    fail: (_error: unknown) => {},
    run: async (): Promise<Result> => {
      write.writing = true;
      try {
        return await new Promise<Result>((resolve, reject) => {
          write.settle = resolve;
          write.fail = reject;
        });
      } finally {
        write.writing = false;
      }
    },
  };
  return write;
}

/**
 * react-hook-form as a screen uses it, over plain `values`: `Controller`
 * (list it in `expand`) renders its field, and a submit sets `isSubmitting`
 * until its handler settles, which `submitted` then awaits. Validation is not
 * run.
 */
export function fakeHookForm<Values extends Record<string, unknown>>(
  values: Values,
) {
  const form = {
    values: { ...values },
    isSubmitting: false,
    errors: {} as Record<string, { message: string }>,
    submitted: Promise.resolve(),
  };
  const module = {
    useForm: () => ({
      control: {},
      handleSubmit:
        (handler: (submitted: Values) => Promise<void>) => async () => {
          form.isSubmitting = true;
          form.submitted = handler({ ...form.values }).finally(() => {
            form.isSubmitting = false;
          });
          await form.submitted;
        },
      setError: (name: string, error: { message: string }) => {
        form.errors[name] = error;
      },
      setValue: (name: keyof Values, value: Values[keyof Values]) => {
        form.values[name] = value;
      },
      trigger: async () => true,
      watch: (name?: keyof Values) =>
        name === undefined ? { ...form.values } : form.values[name],
      getFieldState: () => ({ isDirty: false }),
      formState: { errors: form.errors, isSubmitting: form.isSubmitting },
    }),
    useWatch: () => ({ ...form.values }),
    Controller: function Controller({
      name,
      render,
    }: {
      name: keyof Values;
      render: (props: object) => unknown;
    }) {
      return render({
        field: {
          value: form.values[name],
          onChange: (value: Values[keyof Values]) => {
            form.values[name] = value;
          },
          onBlur: () => undefined,
        },
      });
    },
  };
  return { form, module };
}
