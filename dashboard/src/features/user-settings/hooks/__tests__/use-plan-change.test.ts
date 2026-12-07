import { beforeEach, describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  CancelScheduledPlanChangeDocument,
  GetAiCfoUsageDocument,
  GetCurrentUserDocument,
  GetSubscriptionStatusDocument,
} from "@/graphql/definitions";
import {
  useCancelScheduledPlanChange,
  useChangePlan,
} from "../use-plan-change";

const { mockUseMutation } = vi.hoisted(() => ({
  mockUseMutation: vi.fn(() => [vi.fn(), { loading: false }]),
}));
vi.mock("@apollo/client/react", () => ({
  useMutation: mockUseMutation,
  useLazyQuery: () => [vi.fn(), { loading: false }],
}));

/** Each test reads its own hook call at index 0, whatever ran before it. */
beforeEach(() => {
  mockUseMutation.mockClear();
});

describe("useChangePlan", () => {
  it("refetches the plan and the subscription before the change resolves, so callers need no refetch of their own", () => {
    renderHook(() => useChangePlan());

    const [, options] = mockUseMutation.mock.calls[0] as unknown as [
      unknown,
      { refetchQueries: { query: unknown }[]; awaitRefetchQueries: boolean },
    ];
    expect(options.refetchQueries).toEqual([
      { query: GetCurrentUserDocument },
      { query: GetSubscriptionStatusDocument },
      { query: GetAiCfoUsageDocument },
    ]);
    expect(options.awaitRefetchQueries).toBe(true);
  });

  it("refetches the same queries once a bank approves the payment later", async () => {
    const refetchQueries = vi.fn(async () => []);
    mockUseMutation.mockReturnValueOnce([
      vi.fn(),
      { loading: false, client: { refetchQueries } },
    ] as never);
    const { result } = renderHook(() => useChangePlan());

    await result.current[1].refetchPlan();

    expect(refetchQueries).toHaveBeenCalledWith({
      include: [
        GetCurrentUserDocument,
        GetSubscriptionStatusDocument,
        GetAiCfoUsageDocument,
      ],
    });
  });
});

describe("useCancelScheduledPlanChange", () => {
  it("refetches the subscription before the undo resolves, so the Scheduled panel clears without a reload", () => {
    renderHook(() => useCancelScheduledPlanChange());

    const [document, options] = mockUseMutation.mock.calls[0] as unknown as [
      unknown,
      { refetchQueries: { query: unknown }[]; awaitRefetchQueries: boolean },
    ];
    expect(document).toBe(CancelScheduledPlanChangeDocument);
    expect(options.refetchQueries).toEqual([
      { query: GetSubscriptionStatusDocument },
    ]);
    expect(options.awaitRefetchQueries).toBe(true);
  });
});
