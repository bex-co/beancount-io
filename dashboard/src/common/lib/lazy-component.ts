import { lazy, type ComponentType } from "react";

type Loaded<Props> = { default: ComponentType<Props> };

const loads = new Set<() => Promise<unknown>>();

/**
 * `React.lazy` over one shared import (w1/m51). `load` starts or reuses the
 * download, so a module can begin it early or on intent. Once the module has
 * arrived — on the server after its first render, in the browser when the
 * chunk landed before React reached the component — it renders at once
 * instead of suspending for a tick.
 */
export function lazyComponent<Module, Props>(
  importer: () => Promise<Module>,
  pick: (module: Module) => ComponentType<Props>,
) {
  let loaded: Module | undefined;
  let loading: Promise<Module> | undefined;
  const load = () =>
    (loading ??= importer().then((module) => (loaded = module)));
  loads.add(load);
  const Component = lazy(() => {
    if (loaded === undefined)
      return load().then((module) => ({ default: pick(module) }));
    const ready = { default: pick(loaded) };
    // React reads a thenable that resolves synchronously in the same render.
    return {
      then: (resolve: (value: Loaded<Props>) => void) => resolve(ready),
    } as Promise<Loaded<Props>>;
  });
  return { Component, load };
}

/** Settles every lazy component's download, for tests that render at once. */
export function loadLazyComponents() {
  return Promise.allSettled([...loads].map((load) => load()));
}
