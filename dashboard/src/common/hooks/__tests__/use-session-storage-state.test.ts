import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useSessionStorageState } from "../use-session-storage-state";

describe("useSessionStorageState", () => {
  // Save original sessionStorage
  const originalSessionStorage = global.sessionStorage;

  beforeEach(() => {
    // Reset sessionStorage before each test
    global.sessionStorage = {
      ...originalSessionStorage,
      getItem: vi.fn(),
      setItem: vi.fn(),
      removeItem: vi.fn(),
      clear: vi.fn(),
      length: 0,
      key: vi.fn(),
    } as Storage;

    // Clear all mocks
    vi.clearAllMocks();
  });

  afterEach(() => {
    // Restore original sessionStorage
    global.sessionStorage = originalSessionStorage;
  });

  it("should return default value when sessionStorage is empty", () => {
    (sessionStorage.getItem as ReturnType<typeof vi.fn>).mockReturnValue(null);

    const { result } = renderHook(() =>
      useSessionStorageState("test-key", "default-value"),
    );

    expect(result.current[0]).toBe("default-value");
    expect(sessionStorage.getItem).toHaveBeenCalledWith("test-key");
  });

  it("should return stored value when sessionStorage has data", () => {
    (sessionStorage.getItem as ReturnType<typeof vi.fn>).mockReturnValue(
      JSON.stringify("stored-value"),
    );

    const { result } = renderHook(() =>
      useSessionStorageState("test-key", "default-value"),
    );

    expect(result.current[0]).toBe("stored-value");
  });

  it("should update state and sessionStorage", () => {
    (sessionStorage.getItem as ReturnType<typeof vi.fn>).mockReturnValue(null);

    const { result } = renderHook(() =>
      useSessionStorageState("test-key", "default"),
    );

    act(() => {
      result.current[1]("new-value");
    });

    expect(result.current[0]).toBe("new-value");
    expect(sessionStorage.setItem).toHaveBeenCalledWith(
      "test-key",
      JSON.stringify("new-value"),
    );
  });

  it("should support functional updates", () => {
    (sessionStorage.getItem as ReturnType<typeof vi.fn>).mockReturnValue(
      JSON.stringify(5),
    );

    const { result } = renderHook(() => useSessionStorageState("counter", 0));

    act(() => {
      result.current[1]((prev) => prev + 1);
    });

    expect(result.current[0]).toBe(6);
    expect(sessionStorage.setItem).toHaveBeenCalledWith(
      "counter",
      JSON.stringify(6),
    );
  });

  it("should remove from sessionStorage and reset to default", () => {
    (sessionStorage.getItem as ReturnType<typeof vi.fn>).mockReturnValue(
      JSON.stringify("stored-value"),
    );

    const { result } = renderHook(() =>
      useSessionStorageState("test-key", "default-value"),
    );

    act(() => {
      result.current[2](); // Call removeValue
    });

    expect(result.current[0]).toBe("default-value");
    expect(sessionStorage.removeItem).toHaveBeenCalledWith("test-key");
  });

  it("should return default value on deserialization error", () => {
    (sessionStorage.getItem as ReturnType<typeof vi.fn>).mockReturnValue(
      "invalid-json",
    );

    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    const { result } = renderHook(() =>
      useSessionStorageState("test-key", "default-value"),
    );

    expect(result.current[0]).toBe("default-value");
    expect(consoleWarnSpy).toHaveBeenCalledWith(
      'Failed to read sessionStorage key "test-key":',
      expect.any(Error),
    );

    consoleWarnSpy.mockRestore();
  });

  it("should fall back when sessionStorage getter throws", () => {
    const descriptor = Object.getOwnPropertyDescriptor(
      globalThis,
      "sessionStorage",
    );
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new DOMException("Storage access denied", "SecurityError");
      },
    });
    const consoleWarnSpy = vi
      .spyOn(console, "warn")
      .mockImplementation(() => {});

    try {
      const { result } = renderHook(() =>
        useSessionStorageState("test-key", "default-value"),
      );

      expect(result.current[0]).toBe("default-value");
      expect(consoleWarnSpy).toHaveBeenCalledWith(
        'Failed to read sessionStorage key "test-key":',
        expect.any(DOMException),
      );
    } finally {
      consoleWarnSpy.mockRestore();
      if (descriptor) {
        Object.defineProperty(globalThis, "sessionStorage", descriptor);
      }
    }
  });
});
