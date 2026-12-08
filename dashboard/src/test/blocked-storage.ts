/**
 * Make `localStorage` behave as in a browser that blocks site data (or
 * third-party cookies, inside an embed's iframe): reading the property itself
 * throws a SecurityError. A mocked `getItem` that throws is not enough, since
 * code that reads the property outside its `try` would still pass.
 *
 * Returns a function that puts the previous `localStorage` back.
 */
export function blockLocalStorage(): () => void {
  const targets = [...new Set<object>([globalThis, window])];
  const saved = targets.map(
    (target) =>
      [
        target,
        Object.getOwnPropertyDescriptor(target, "localStorage"),
      ] as const,
  );
  for (const target of targets) {
    Object.defineProperty(target, "localStorage", {
      configurable: true,
      get() {
        throw new DOMException(
          "Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
          "SecurityError",
        );
      },
    });
  }
  return () => {
    for (const [target, descriptor] of saved) {
      if (descriptor) Object.defineProperty(target, "localStorage", descriptor);
      else Reflect.deleteProperty(target, "localStorage");
    }
  };
}
