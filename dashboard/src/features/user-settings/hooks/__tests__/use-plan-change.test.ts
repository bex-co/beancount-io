import { beforeEach, describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import {
  GetAiCfoUsageDocument,
  GetCurrentUserDocument,
  GetSubscriptionStatusDocument,
} from "@/graphql/definitions";
import { useChangePlan } from "../use-plan-change";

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
  it("answers without waiting for the plan and the subscription, which it reads again, so callers need no refetch of their own", async () => {
    const refetchQueries = vi.fn(() => new Promise(() => {}));
    mockUseMutation.mockReturnValueOnce([
      vi.fn(async () => "the answer"),
      { loading: false, client: { refetchQueries } },
    ] as never);
    const { result } = renderHook(() => useChangePlan());

    await expect(
      result.current[0]({ variables: { clientId: "web", priceId: "price" } }),
    ).resolves.toBe("the answer");

    expect(refetchQueries).toHaveBeenCalledExactlyOnceWith({
      include: [
        GetCurrentUserDocument,
        GetSubscriptionStatusDocument,
        GetAiCfoUsageDocument,
      ],
    });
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
