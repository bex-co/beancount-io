import { act, renderHook } from "@testing-library/react";
import { CombinedGraphQLErrors } from "@apollo/client/errors";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  useOptionalRead,
  useReadFailure,
  useReadsTogether,
} from "../use-read-failure";

/**
 * The cases that the pages do not show one by one; what a page keeps, with
 * the real queries and toast, is in `refresh-keeps-page.test.tsx`.
 */

const reported = vi.hoisted(() => ({
  error: undefined as unknown,
  retry: () => {},
  stay: undefined as boolean | undefined,
}));
vi.mock("../use-refresh-failed-toast", () => ({
  useRefreshFailedToast: (
    error: unknown,
    retry: () => void,
    { stay }: { stay?: boolean } = {},
  ) => Object.assign(reported, { error, retry, stay }),
}));

const offline = new TypeError("Failed to fetch");
const refused = new CombinedGraphQLErrors({
  errors: [{ message: "refused", extensions: { code: "FORBIDDEN" } }],
});
const read = (data: unknown, error?: Error) => ({
  data,
  error,
  loading: false,
  refetch: vi.fn(() => Promise.resolve()),
});

beforeEach(() => void Object.assign(reported, { error: undefined }));

describe("useReadFailure", () => {
  it("reports a failed refresh, and reads again what failed", () => {
    const [first, second, extra] = [
      read("rows"),
      read("prices", offline),
      read("day", offline),
    ];
    const { result } = renderHook(() =>
      useReadFailure([first, second], { optional: [extra] }),
    );
    expect(result.current.failure).toBeUndefined();
    expect(reported).toMatchObject({ error: offline, stay: true });

    act(() => reported.retry());
    expect(first.refetch).not.toHaveBeenCalled();
    expect(second.refetch).toHaveBeenCalledOnce();
    expect(extra.refetch).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "one of the reads has no data",
      [read("rows", offline), read(null, offline)],
    ],
    ["the server refused one", [read("rows", refused), read("prices")]],
  ])("gives the error to the view alone when %s", async (_, reads) => {
    const { result } = renderHook(() => useReadFailure(reads));
    expect(result.current.failure).toBeDefined();
    expect(reported.error).toBeUndefined();

    await act(async () => result.current.retry());
    for (const { error, refetch } of reads) {
      expect(refetch).toHaveBeenCalledTimes(error ? 1 : 0);
    }
  });

  it("does not keep an empty list, and still answers the toast", () => {
    const { result } = renderHook(() =>
      useReadFailure([read([], offline)], { empty: true }),
    );
    expect(result.current.failure).toBe(offline);
    expect(reported.error).toBe(offline);
  });
});

describe("useOptionalRead", () => {
  it.each([
    ["is silent about a first read", undefined, offline, undefined],
    ["is silent about a refusal", "day", refused, undefined],
    ["reports a failed refresh", "day", offline, offline],
  ])("%s", (_, data, error, expected) => {
    renderHook(() => useOptionalRead(read(data, error)));
    expect(reported).toMatchObject({ error: expected, stay: true });
  });
});

describe("useReadsTogether", () => {
  const settled = (data: string) => ({ data, loading: false });
  const loading = (data?: string) => ({ data, loading: true });
  const failed = (data?: string) => ({ data, loading: false, error: offline });

  function answers(
    ...steps: [
      scope: string,
      rows: ReturnType<typeof failed | typeof loading>,
      prices: ReturnType<typeof failed | typeof loading>,
    ][]
  ) {
    const { result, rerender } = renderHook(
      ([scope, rows, prices]) => useReadsTogether([rows, prices], scope),
      { initialProps: steps[0] },
    );
    return steps.map((step) => {
      rerender(step);
      return result.current;
    });
  }

  it("changes both halves at once", () => {
    const old = ["rows 1", "prices 1"];
    expect(
      answers(
        ["2025", settled("rows 1"), settled("prices 1")],
        ["2025", loading("rows 1"), loading("prices 1")],
        ["2025", settled("rows 2"), loading("prices 1")],
        ["2025", settled("rows 2"), failed("prices 1")],
        ["2025", settled("rows 2"), settled("prices 2")],
      ),
    ).toEqual([old, old, old, old, ["rows 2", "prices 2"]]);
  });

  it("has nothing for another scope, also when one half is known", () => {
    expect(
      answers(
        ["2025", settled("rows 1"), settled("prices 1")],
        ["2026", loading("rows 3"), settled("prices 1")],
        ["2026", failed("rows 3"), settled("prices 1")],
      ).slice(1),
    ).toEqual([undefined, undefined]);
  });

  it("has nothing once a read has no data for what it now asks", () => {
    expect(
      answers(
        ["2025", settled("rows 1"), settled("prices 1")],
        ["2025", loading(), settled("prices 1")],
        ["2025", failed(), settled("prices 1")],
      ).slice(1),
    ).toEqual([undefined, undefined]);
  });
});
