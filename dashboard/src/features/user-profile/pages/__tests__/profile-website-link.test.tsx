import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import UserProfilePage from "../user-profile-page";

let website: string | null = null;

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  useParams: () => ({ username: "open_ledger" }),
  useSearch: () => ({}),
  Link: ({ children, ...rest }: { children?: React.ReactNode }) => (
    <a {...rest}>{children}</a>
  ),
}));

vi.mock("../../hooks/use-user-profile", () => ({
  useUserProfile: () => ({
    profile: {
      username: "open_ledger",
      fullName: "Open Ledger",
      avatarUrl: null,
      bio: null,
      location: null,
      website,
      created: "2024-01-01T00:00:00Z",
      followersCount: 0,
      followingCount: 0,
      starredReposCount: 0,
    },
    isFollowing: false,
    activities: [],
    repositories: [],
    isInitialLoading: false,
    error: undefined,
    refetch: vi.fn(),
  }),
}));

vi.mock("@/common/hooks/use-root-context", () => ({
  useRootContext: () => ({ userProfile: null }),
}));
vi.mock("../../components/user-profile-tabs", () => ({
  UserProfileTabs: () => null,
}));
vi.mock("../../components/user-profile-header", () => ({
  UserProfileHeader: () => null,
}));
vi.mock("../../components/follow-button", () => ({
  FollowButton: () => null,
}));

afterEach(() => {
  cleanup();
  website = null;
});

describe("a profile's website", () => {
  it.each(["https://example.com", "http://example.com/me"])(
    "links %s",
    (address) => {
      website = address;
      render(<UserProfilePage />);
      expect(screen.getByRole("link", { name: address })).toHaveAttribute(
        "href",
        address,
      );
    },
  );

  it.each(["javascript:alert(1)", "data:text/html,x", "/api-gateway/x"])(
    "shows %s as text, with no link",
    (address) => {
      website = address;
      render(<UserProfilePage />);
      expect(screen.getByText(address).closest("a")).toBeNull();
      expect(
        document.querySelector(`a[href="${CSS.escape(address)}"]`),
      ).toBeNull();
    },
  );
});
