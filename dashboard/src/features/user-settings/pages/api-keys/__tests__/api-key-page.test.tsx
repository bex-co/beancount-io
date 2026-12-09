import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { GetCurrentUserDocument } from "@/graphql/definitions";
import type { ApiKeyListItem } from "../api-key-utils";
import ApiKeysSettingsPage from "../index";

const mockRefetch = vi.fn(async () => undefined);
let tier: string | undefined;
let hydrated = true;
let queryResult: {
  data?: { apiKeys: ApiKeyListItem[] };
  loading: boolean;
  error?: Error;
  refetch: typeof mockRefetch;
};

vi.mock("@apollo/client/react", () => ({
  useQuery: (document: unknown) =>
    document === GetCurrentUserDocument
      ? { data: tier ? { userProfile: { tier } } : undefined }
      : queryResult,
  useMutation: () => [vi.fn(), { loading: false, reset: vi.fn() }],
}));

vi.mock("@tanstack/react-router", async () => {
  const { routerMock } = await import("@/test/mocks/router");
  return { ...routerMock, useHydrated: () => hydrated };
});

vi.mock("@/common/components/seo/page-seo", () => ({
  PageSEO: () => null,
}));

vi.mock("@/common/hooks/use-hides-billing", () => ({
  useHidesBilling: () => false,
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const baseKey: ApiKeyListItem = {
  __typename: "ApiKeyType",
  id: "key-active",
  name: "Reporting",
  keyPrefix: "bcio_safe",
  scopes: ["ledger.read"],
  ledgerScope: "alice/books",
  lastUsedAt: null,
  expiresAt: null,
  revokedAt: null,
  createdAt: "2026-08-29T10:00:00.000Z",
};

describe("ApiKeysSettingsPage", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    tier = undefined;
    hydrated = true;
    queryResult = { loading: false, refetch: mockRefetch };
  });

  it("tells a Free reader how to enable token creation before opening the form", () => {
    tier = "FREE";
    render(<ApiKeysSettingsPage />);

    expect(
      screen.getByText("Creating personal access tokens requires a paid plan."),
    ).toBeVisible();
    expect(
      screen.getByRole("link", { name: "Upgrade to unlock" }),
    ).toHaveAttribute(
      "href",
      expect.stringMatching(
        /^\/settings\/billing\?.*from=personal_access_tokens/,
      ),
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the plan requirement while the browser checks the app session", () => {
    tier = "FREE";
    hydrated = false;
    render(<ApiKeysSettingsPage />);
    expect(
      screen.getByText("Creating personal access tokens requires a paid plan."),
    ).toBeVisible();
    expect(
      screen.queryByRole("link", { name: "Upgrade to unlock" }),
    ).not.toBeInTheDocument();
  });

  it.each(["GROWTH", undefined])(
    "leaves the upgrade prompt out for tier %s",
    (profileTier) => {
      tier = profileTier;
      render(<ApiKeysSettingsPage />);
      expect(
        screen.queryByRole("link", { name: "Upgrade to unlock" }),
      ).not.toBeInTheDocument();
    },
  );

  it("renders the initial loading state", () => {
    queryResult = { loading: true, refetch: mockRefetch };
    render(<ApiKeysSettingsPage />);

    expect(screen.getByText("Loading personal access tokens…")).toBeVisible();
  });

  it("renders the empty state without inventing a secret", () => {
    queryResult = {
      data: { apiKeys: [] },
      loading: false,
      refetch: mockRefetch,
    };
    render(<ApiKeysSettingsPage />);

    expect(screen.getByText("No personal access tokens")).toBeVisible();
    expect(
      screen.getByText(/Use a token as your Git password over HTTPS/),
    ).toBeVisible();
    expect(
      screen.queryByLabelText("Personal access token"),
    ).not.toBeInTheDocument();
  });

  it("renders a recoverable load error", async () => {
    queryResult = {
      loading: false,
      error: new Error("offline"),
      refetch: mockRefetch,
    };
    render(<ApiKeysSettingsPage />);

    expect(
      screen.getByText("Failed to load personal access tokens"),
    ).toBeVisible();
    const retry = screen.getByRole("button", { name: "Try again" });
    fireEvent.click(retry);
    await waitFor(() => expect(retry).toBeEnabled());
    expect(mockRefetch).toHaveBeenCalledOnce();
  });

  it("renders active, expired, and revoked metadata-only entries", () => {
    queryResult = {
      data: {
        apiKeys: [
          baseKey,
          {
            ...baseKey,
            id: "key-expired",
            name: "Old importer",
            expiresAt: "2020-01-01T00:00:00.000Z",
          },
          {
            ...baseKey,
            id: "key-revoked",
            name: "Retired job",
            revokedAt: "2026-08-29T11:00:00.000Z",
          },
        ],
      },
      loading: false,
      refetch: mockRefetch,
    };
    render(<ApiKeysSettingsPage />);

    expect(screen.getByText("Active")).toBeVisible();
    expect(screen.getByText("Expired")).toBeVisible();
    expect(screen.getByText("Revoked")).toBeVisible();
    expect(screen.getAllByText(/bcio_safe…/)).toHaveLength(3);
    expect(
      screen.queryByLabelText("Personal access token"),
    ).not.toBeInTheDocument();
  });
});
