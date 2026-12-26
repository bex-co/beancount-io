import fs from "fs";
import path from "path";
import {
  DEFAULT_TOAST_DURATION,
  MAX_ERROR_TOAST_DURATION,
  requireToastContext,
  toastDuration,
  withToast,
  withoutToast,
} from "../toast-queue";

/**
 * The toast queue the provider runs on. This file used to assert only against
 * objects it built itself (and `expect(true).toBe(true)`); the queue now lives
 * in an import-free module the provider uses and this file imports.
 */
describe("toast queue", () => {
  const a = { id: "1", message: "Saved", type: "success" as const };
  const b = { id: "2", message: "Copied", type: "text" as const };

  it("shows a toast for the default duration unless told otherwise", () => {
    // Two seconds, as every caller that passes no duration expects.
    expect(DEFAULT_TOAST_DURATION).toBe(2000);
    expect(toastDuration({ message: "x", type: "text" })).toBe(
      DEFAULT_TOAST_DURATION,
    );
    expect(toastDuration({ message: "x", type: "text", duration: 5000 })).toBe(
      5000,
    );
    expect(toastDuration({ message: "x", type: "text", duration: 0 })).toBe(
      DEFAULT_TOAST_DURATION,
    );
  });

  it("keeps a loading toast up until its work settles (w21/299)", () => {
    // "Saving…" showed for two seconds, and later for sixty, while the form
    // still waited for a slow write (w23-routine/552).
    expect(toastDuration({ message: "Saving…", type: "loading" })).toBe(null);
    // Only a loading toast: the others keep their durations.
    expect(toastDuration({ message: "Saved", type: "success" })).toBe(
      DEFAULT_TOAST_DURATION,
    );
    // A caller that names a duration still gets it.
    expect(
      toastDuration({ message: "x", type: "loading", duration: 3000 }),
    ).toBe(3000);
  });

  it("gives an error toast time to be read, within a cap", () => {
    // A 26-word refusal used to vanish after two seconds (w21/001).
    expect(toastDuration({ message: "Network down", type: "error" })).toBe(
      DEFAULT_TOAST_DURATION + 60 * "Network down".length,
    );
    expect(toastDuration({ message: "x".repeat(400), type: "error" })).toBe(
      MAX_ERROR_TOAST_DURATION,
    );
    expect(
      toastDuration({
        message: "x".repeat(400),
        type: "error",
        duration: 3000,
      }),
    ).toBe(3000);
    expect(toastDuration({ message: "x".repeat(400), type: "success" })).toBe(
      DEFAULT_TOAST_DURATION,
    );
  });

  it("queues toasts in order without mutating the current list", () => {
    const current = [a];
    expect(withToast(current, b)).toEqual([a, b]);
    expect(current).toEqual([a]);
  });

  it("dismisses only the toast with that id", () => {
    expect(withoutToast([a, b], "1")).toEqual([b]);
    expect(withoutToast([a, b], "missing")).toEqual([a, b]);
  });

  it("is what the provider adds, removes and times out with", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "index.tsx"),
      "utf8",
    );
    expect(source.includes("withToast(prev, { id, ...message })")).toBe(true);
    expect(source.includes("withoutToast(prev, id)")).toBe(true);
    expect(source.includes("toastDuration(message)")).toBe(true);
    // No timer at all without a duration: `setTimeout(…, null)` ends at once.
    expect(
      source.includes(
        "if (duration !== null) setTimeout(() => removeToast(id), duration)",
      ),
    ).toBe(true);
  });
});

describe("toast context", () => {
  it("throws for a component rendered outside ToastProvider", () => {
    // The context defaults to null; a silent no-op showToast hid missing
    // providers before (w4/029).
    expect(() => requireToastContext(null)).toThrow(
      "useToast must be used within a ToastProvider",
    );
  });

  it("returns the provider's value when one is mounted", () => {
    const value = { showToast: () => () => undefined };
    expect(requireToastContext(value)).toBe(value);
  });
});
