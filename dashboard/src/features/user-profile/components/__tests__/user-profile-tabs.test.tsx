import { afterEach, describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { DirectionProvider } from "@radix-ui/react-direction";
import { UserProfileTabs } from "../user-profile-tabs";
import type {
  UserActivityFeedItem,
  UserRepository,
} from "@/graphql/definitions";

// Mock TanStack Router
const mockNavigate = vi.fn();
vi.mock("@tanstack/react-router", () => ({
  useHydrated: () => true,
  Link: ({ children, to, params, ...props }: any) => (
    <a
      href={`${to}/${params?.ledgerOwner || params?.username || ""}/${params?.ledgerName || ""}`}
      {...props}
    >
      {children}
    </a>
  ),
  useNavigate: () => mockNavigate,
  // The collection checks the current destination before letting a debounced
  // search write land, so the mock router stays on this profile — the same
  // route id *and* the same username, since another profile shares the id.
  useRouter: () => ({
    state: {
      matches: [
        { routeId: "/ledger/$username", params: { username: "testuser" } },
      ],
      pendingMatches: undefined,
    },
  }),
  // The ledger collection reads its list state (q/sort/show) from the profile
  // route's search params.
  useSearch: () => ({}),
}));

// Mock hook results
const mockFollowersResult = {
  followers: [] as Array<{
    username: string;
    fullName: string | null;
    avatarUrl: string | null;
    bio: string | null;
  }>,
  total: 0,
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: null,
  loadMoreError: null,
  loadMore: vi.fn(),
  retryLoadMore: vi.fn(),
};

const mockFollowingResult = {
  following: [] as Array<{
    username: string;
    fullName: string | null;
    avatarUrl: string | null;
    bio: string | null;
  }>,
  total: 0,
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: null,
  loadMoreError: null,
  loadMore: vi.fn(),
  retryLoadMore: vi.fn(),
};

const mockStarredReposResult = {
  starredRepos: [] as Array<{
    name: string;
    fullName: string;
    description: string | null;
    isPrivate: boolean;
    updatedAt: string;
    starsCount: number | null;
  }>,
  total: 0,
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: null,
  loadMoreError: null,
  loadMore: vi.fn(),
  retryLoadMore: vi.fn(),
};

// Mock hooks
vi.mock("../../hooks/use-user-followers", () => ({
  useUserFollowers: () => mockFollowersResult,
}));

vi.mock("../../hooks/use-user-following", () => ({
  useUserFollowing: () => mockFollowingResult,
}));

vi.mock("../../hooks/use-user-starred-repos", () => ({
  useUserStarredRepos: () => mockStarredReposResult,
}));

// The Ledgers tab's collection reads its pages from the server; here it shows
// `serverLedgers.current` as one server page would.
const serverLedgers = vi.hoisted(() => ({ current: [] as UserRepository[] }));
vi.mock("../../hooks/use-profile-ledgers", async () => {
  const { localProfileLedgers } = await import("../../__tests__/ledger-pages");
  return {
    useProfileLedgers: ({ show }: { show: number }) =>
      localProfileLedgers(serverLedgers.current, show),
  };
});

// Mock useTranslations hook
let mockLanguage = "en";
vi.mock("@/common/hooks/use-translations", () => ({
  useTranslations: () => ({
    i18n: { language: mockLanguage },
    t: (key: string) => {
      const translations: Record<string, string> = {
        "userProfile.tabs.overview": "Ledgers",
        "userProfile.tabs.followers": "Followers",
        "userProfile.tabs.following": "Following",
        "userProfile.tabs.starred": "Starred",
        "userProfile.recentActivity": "Recent Activity",
        "userProfile.noActivity": "No recent activity",
        "userProfile.repositories": "Ledgers",
        "userProfile.noRepositories": "No repositories",
        "userProfile.private": "Private",
        "userProfile.public": "Public",
        "userProfile.updated": "Updated",
        "userProfile.noFollowers": "No followers yet",
        "userProfile.noFollowing": "Not following anyone yet",
        "userProfile.noStarredRepos": "No starred repositories",
        "userProfile.showMore": "Show more",
        "userProfile.loadMoreError": "Could not load more results.",
        "common.tryAgain": "Try again",
      };
      return translations[key] || key;
    },
  }),
}));

describe("UserProfileTabs", () => {
  const mockActivities: UserActivityFeedItem[] = [
    {
      id: "1",
      content: "Created a new ledger",
      repoName: "my-ledger",
      createdAt: new Date("2024-01-15T10:00:00Z").toISOString(),
    },
  ];

  const mockRepositories: UserRepository[] = [
    {
      name: "my-ledger",
      fullName: "testuser/my-ledger",
      description: "Personal finance tracking",
      isPrivate: false,
      updatedAt: new Date("2024-01-15T10:00:00Z").toISOString(),
      starsCount: 5,
    },
  ];

  beforeEach(() => {
    vi.clearAllMocks();
    mockLanguage = "en";
    serverLedgers.current = [];
    mockFollowersResult.followers = [];
    mockFollowersResult.total = 0;
    mockFollowersResult.loading = false;
    mockFollowersResult.loadingMore = false;
    mockFollowersResult.hasMore = false;
    mockFollowersResult.error = null;
    mockFollowersResult.loadMoreError = null;

    mockFollowingResult.following = [];
    mockFollowingResult.total = 0;
    mockFollowingResult.loading = false;
    mockFollowingResult.loadingMore = false;
    mockFollowingResult.hasMore = false;
    mockFollowingResult.error = null;
    mockFollowingResult.loadMoreError = null;

    mockStarredReposResult.starredRepos = [];
    mockStarredReposResult.total = 0;
    mockStarredReposResult.loading = false;
    mockStarredReposResult.loadingMore = false;
    mockStarredReposResult.hasMore = false;
    mockStarredReposResult.error = null;
    mockStarredReposResult.loadMoreError = null;
  });

  describe("Tab Rendering", () => {
    it("should render all tabs", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={10}
          followingCount={20}
          starredReposCount={5}
        />,
      );

      expect(screen.getByRole("tab", { name: "Ledgers" })).toBeInTheDocument();
      expect(screen.getByText(/Followers \(10\)/)).toBeInTheDocument();
      expect(screen.getByText(/Following \(20\)/)).toBeInTheDocument();
      expect(screen.getByText(/Starred \(5\)/)).toBeInTheDocument();
    });

    it("should show overview tab by default", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      expect(screen.getByText("Recent Activity")).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: /^Ledgers/ }),
      ).toBeInTheDocument();
    });

    it.each([
      ["en", "1,044", "128", "0"],
      ["fa", "۱٬۰۴۴", "۱۲۸", "۰"],
    ])(
      "formats the tab counts in %s",
      (language, followers, following, starred) => {
        mockLanguage = language;
        render(
          <UserProfileTabs
            username="testuser"
            activities={[]}
            repositories={[]}
            followersCount={1044}
            followingCount={128}
            starredReposCount={0}
          />,
        );

        expect(
          screen.getByRole("tab", { name: `Followers (${followers})` }),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("tab", { name: `Following (${following})` }),
        ).toBeInTheDocument();
        expect(
          screen.getByRole("tab", { name: `Starred (${starred})` }),
        ).toBeInTheDocument();
      },
    );
  });

  describe("Tab Switching", () => {
    it("should switch to followers tab when clicked", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followersTab = screen.getByText(/Followers/);
      await user.click(followersTab);

      await waitFor(() => {
        expect(screen.getByText("No followers yet")).toBeInTheDocument();
      });
    });

    it("should switch to following tab when clicked", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followingTab = screen.getByText(/Following/);
      await user.click(followingTab);

      await waitFor(() => {
        expect(
          screen.getByText("Not following anyone yet"),
        ).toBeInTheDocument();
      });
    });

    it("should switch to starred tab when clicked", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        expect(screen.getByText("No starred repositories")).toBeInTheDocument();
      });
    });
  });

  describe("Overview Tab", () => {
    it("should display recent activities", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={mockActivities}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      expect(
        screen.getByRole("link", { name: "Created a new ledger" }),
      ).toHaveAttribute("href", expect.stringContaining("testuser/my-ledger"));
    });

    it("should display repositories", () => {
      serverLedgers.current = mockRepositories;
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={mockRepositories}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      expect(screen.getByText("my-ledger")).toBeInTheDocument();
      expect(screen.getByText("Personal finance tracking")).toBeInTheDocument();
    });

    it("should show empty state when no activities", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      expect(screen.getByText("No recent activity")).toBeInTheDocument();
    });

    it("should show empty state when no repositories", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      expect(screen.getByText("No repositories")).toBeInTheDocument();
    });

    it("should let visitors reveal repositories beyond the first page", async () => {
      const user = userEvent.setup();
      const manyRepos: UserRepository[] = Array.from(
        { length: 15 },
        (_, i) => ({
          name: `repo-${i}`,
          fullName: `testuser/repo-${i}`,
          description: `Repo ${i}`,
          isPrivate: false,
          updatedAt: new Date().toISOString(),
          starsCount: i,
        }),
      );

      serverLedgers.current = manyRepos;
      const { container } = render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={manyRepos}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      expect(container.querySelectorAll('a[href*="/ledger/"]')).toHaveLength(
        12,
      );
      await user.click(
        screen.getByRole("button", { name: "userProfile.showMoreLedgers" }),
      );

      // The revealed count is profile URL state (so Back restores it), so the
      // reveal is a replace navigation rather than local state. It addresses
      // the profile explicitly so it cannot resolve against a ledger route the
      // reader has already started. The rendered result of that navigation is
      // covered in ledger-collection.test.tsx.
      const navigation = mockNavigate.mock.calls.at(-1)?.[0];
      expect(navigation).toMatchObject({
        to: "/ledger/$username",
        params: { username: "testuser" },
        replace: true,
      });
      expect(navigation.search({ tab: "overview" })).toEqual({
        tab: "overview",
        show: 24,
      });
    });
  });

  it("keeps activity compact and lets visitors expand and collapse the timeline", async () => {
    const user = userEvent.setup();
    const activities = Array.from({ length: 7 }, (_, index) => ({
      id: String(index),
      // A line the dashboard shows as the server wrote it; commits and new
      // ledgers are said in the reader's language (profile-activity-language).
      type: "publish_release",
      content: `Update ${index}`,
      repoName: "shared",
      repoFullName: "another-owner/shared",
      createdAt: `2026-01-0${index + 1}T00:00:00Z`,
    }));
    render(
      <UserProfileTabs
        username="testuser"
        activities={activities}
        repositories={[]}
        followersCount={0}
        followingCount={0}
        starredReposCount={0}
      />,
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    expect(screen.queryByText("Update 0")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Update 6" })).toHaveAttribute(
      "href",
      expect.stringContaining("another-owner/shared"),
    );
    await user.click(
      screen.getByRole("button", { name: "userProfile.showAllActivity" }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(7);
    expect(
      screen.getByRole("button", { name: "userProfile.showLessActivity" }),
    ).toHaveAttribute("aria-expanded", "true");
    await user.click(
      screen.getByRole("button", { name: "userProfile.showLessActivity" }),
    );
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
  });

  describe("Followers Tab", () => {
    it("should show loading state", async () => {
      mockFollowersResult.loading = true;
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followersTab = screen.getByText(/Followers/);
      await user.click(followersTab);

      await waitFor(() => {
        const spinner = document.querySelector(".animate-spin");
        expect(spinner).toBeInTheDocument();
      });
    });

    it("should show empty state when no followers", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followersTab = screen.getByText(/Followers/);
      await user.click(followersTab);

      await waitFor(() => {
        expect(screen.getByText("No followers yet")).toBeInTheDocument();
      });
    });

    it("should display followers when loaded", async () => {
      mockFollowersResult.followers = [
        {
          username: "follower1",
          fullName: "Follower One",
          avatarUrl: "https://example.com/avatar.jpg",
          bio: "Test bio",
        },
      ];

      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={1}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followersTab = screen.getByText(/Followers/);
      await user.click(followersTab);

      await waitFor(() => {
        expect(screen.getByText("Follower One")).toBeInTheDocument();
        expect(screen.getByText("@follower1")).toBeInTheDocument();
      });
    });
  });

  describe("Following Tab", () => {
    it("should show loading state", async () => {
      mockFollowingResult.loading = true;
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followingTab = screen.getByText(/Following/);
      await user.click(followingTab);

      await waitFor(() => {
        const spinner = document.querySelector(".animate-spin");
        expect(spinner).toBeInTheDocument();
      });
    });

    it("should show empty state when not following anyone", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followingTab = screen.getByText(/Following/);
      await user.click(followingTab);

      await waitFor(() => {
        expect(
          screen.getByText("Not following anyone yet"),
        ).toBeInTheDocument();
      });
    });

    it("should display following users when loaded", async () => {
      mockFollowingResult.following = [
        {
          username: "following1",
          fullName: "Following One",
          avatarUrl: "https://example.com/avatar.jpg",
          bio: "Test bio",
        },
      ];

      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={1}
          starredReposCount={0}
        />,
      );

      const followingTab = screen.getByText(/Following/);
      await user.click(followingTab);

      await waitFor(() => {
        expect(screen.getByText("Following One")).toBeInTheDocument();
        expect(screen.getByText("@following1")).toBeInTheDocument();
      });
    });
  });

  describe("Starred Tab", () => {
    it("should show loading state", async () => {
      mockStarredReposResult.loading = true;
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        const spinner = document.querySelector(".animate-spin");
        expect(spinner).toBeInTheDocument();
      });
    });

    it("should show empty state when no starred repos", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        expect(screen.getByText("No starred repositories")).toBeInTheDocument();
      });
    });

    it("should display starred repos when loaded", async () => {
      mockStarredReposResult.starredRepos = [
        {
          name: "starred-repo",
          fullName: "owner/starred-repo",
          description: "A starred repository",
          isPrivate: false,
          updatedAt: new Date("2024-01-15T10:00:00Z").toISOString(),
          starsCount: 42,
        },
      ];

      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={1}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        expect(screen.getByText("starred-repo")).toBeInTheDocument();
        expect(screen.getByText("A starred repository")).toBeInTheDocument();
      });
    });
  });

  describe("Grid Layouts", () => {
    it("should use correct grid layout for overview", () => {
      const { container } = render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const overviewGrid = container.querySelector(
        ".grid.grid-cols-1.items-start",
      );
      expect(overviewGrid).toBeInTheDocument();
    });

    it("should use correct grid layout for followers", async () => {
      mockFollowersResult.followers = [
        {
          username: "follower1",
          fullName: "Follower One",
          avatarUrl: null,
          bio: null,
        },
      ];

      const user = userEvent.setup();
      const { container } = render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={1}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followersTab = screen.getByText(/Followers/);
      await user.click(followersTab);

      await waitFor(() => {
        const grid = container.querySelector(
          ".grid.grid-cols-1.sm\\:grid-cols-2.lg\\:grid-cols-3",
        );
        expect(grid).toBeInTheDocument();
      });
    });

    it("should use correct grid layout for starred", async () => {
      mockStarredReposResult.starredRepos = [
        {
          name: "repo1",
          fullName: "user/repo1",
          description: "Test",
          isPrivate: false,
          updatedAt: new Date().toISOString(),
          starsCount: 1,
        },
      ];

      const user = userEvent.setup();
      const { container } = render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={1}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        const grid = container.querySelector(
          ".grid.grid-cols-1.sm\\:grid-cols-2.lg\\:grid-cols-3",
        );
        expect(grid).toBeInTheDocument();
      });
    });
  });

  describe("URL Navigation Integration", () => {
    it("should respect initialTab prop and show starred tab", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="starred"
        />,
      );

      // Should show starred tab content immediately
      expect(screen.getByText("No starred repositories")).toBeInTheDocument();
    });

    it("should respect initialTab prop and show followers tab", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="followers"
        />,
      );

      // Should show followers tab content immediately
      expect(screen.getByText("No followers yet")).toBeInTheDocument();
    });

    it("should respect initialTab prop and show following tab", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="following"
        />,
      );

      // Should show following tab content immediately
      expect(screen.getByText("Not following anyone yet")).toBeInTheDocument();
    });

    it("should default to overview tab when initialTab is not provided", () => {
      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      // Should show overview tab content
      expect(screen.getByText("Recent Activity")).toBeInTheDocument();
      expect(
        screen.getByRole("heading", { name: /^Ledgers/ }),
      ).toBeInTheDocument();
    });

    it("should call navigate with correct params when clicking starred tab", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalled();
      });
      const navigation = mockNavigate.mock.calls.at(-1)?.[0];
      expect(navigation).toMatchObject({
        to: "/ledger/$username",
        params: { username: "testuser" },
        replace: true,
      });
      // The search is an updater, not a literal: a literal drops every
      // sibling param, so a reader who had searched or sorted the collection
      // lost it by glancing at another tab.
      expect(navigation.search({ q: "gov", sort: "name", show: 24 })).toEqual({
        q: "gov",
        sort: "name",
        show: 24,
        tab: "starred",
      });
    });

    it("should call navigate with correct params when clicking followers tab", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followersTab = screen.getByText(/Followers/);
      await user.click(followersTab);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalled();
      });
      const navigation = mockNavigate.mock.calls.at(-1)?.[0];
      expect(navigation).toMatchObject({
        to: "/ledger/$username",
        params: { username: "testuser" },
        replace: true,
      });
      // The search is an updater, not a literal: a literal drops every
      // sibling param, so a reader who had searched or sorted the collection
      // lost it by glancing at another tab.
      expect(navigation.search({ q: "gov", sort: "name", show: 24 })).toEqual({
        q: "gov",
        sort: "name",
        show: 24,
        tab: "followers",
      });
    });

    it("should call navigate with correct params when clicking following tab", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followingTab = screen.getByText(/Following/);
      await user.click(followingTab);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalled();
      });
      const navigation = mockNavigate.mock.calls.at(-1)?.[0];
      expect(navigation).toMatchObject({
        to: "/ledger/$username",
        params: { username: "testuser" },
        replace: true,
      });
      // The search is an updater, not a literal: a literal drops every
      // sibling param, so a reader who had searched or sorted the collection
      // lost it by glancing at another tab.
      expect(navigation.search({ q: "gov", sort: "name", show: 24 })).toEqual({
        q: "gov",
        sort: "name",
        show: 24,
        tab: "following",
      });
    });

    it("should call navigate with correct params when clicking overview tab", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="starred"
        />,
      );

      const overviewTab = screen.getByRole("tab", { name: "Ledgers" });
      await user.click(overviewTab);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalled();
      });
      const navigation = mockNavigate.mock.calls.at(-1)?.[0];
      expect(navigation).toMatchObject({
        to: "/ledger/$username",
        params: { username: "testuser" },
        replace: true,
      });
      // The search is an updater, not a literal: a literal drops every
      // sibling param, so a reader who had searched or sorted the collection
      // lost it by glancing at another tab.
      expect(navigation.search({ q: "gov", sort: "name", show: 24 })).toEqual({
        q: "gov",
        sort: "name",
        show: 24,
        tab: "overview",
      });
    });

    it("should update active tab when initialTab prop changes", () => {
      const { rerender } = render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="overview"
        />,
      );

      // Initially shows overview
      expect(screen.getByText("Recent Activity")).toBeInTheDocument();

      // Update initialTab prop (simulating URL change)
      rerender(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="starred"
        />,
      );

      // Should now show starred tab
      expect(screen.getByText("No starred repositories")).toBeInTheDocument();
    });

    it("should use replace: true to avoid polluting browser history", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const starredTab = screen.getByText(/Starred/);
      await user.click(starredTab);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith(
          expect.objectContaining({
            replace: true,
          }),
        );
      });
    });

    it("should navigate to correct route with relative path", async () => {
      const user = userEvent.setup();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
        />,
      );

      const followingTab = screen.getByText(/Following/);
      await user.click(followingTab);

      await waitFor(() => {
        expect(mockNavigate).toHaveBeenCalledWith(
          expect.objectContaining({
            to: "/ledger/$username",
            params: { username: "testuser" },
          }),
        );
      });
    });

    it("should not call navigate on initial render", () => {
      mockNavigate.mockClear();

      render(
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={0}
          followingCount={0}
          starredReposCount={0}
          initialTab="starred"
        />,
      );

      // Navigate should not be called on mount, only on tab clicks
      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });
});

/**
 * A narrow profile's tab strip scrolls sideways (w4/335). jsdom has no layout,
 * so this models it: a 382px strip at x4–386 holding 16px of padding either
 * side and the four tabs' widths, whose scroll range runs 0…132 left-to-right
 * and −132…0 right-to-left, as Chromium's does.
 */
describe("UserProfileTabs keeps the selected tab inside its strip", () => {
  const WIDTHS = [100, 110, 120, 152]; // Ledgers, Starred, Following, Followers
  const PAD = 16;
  const VIEW = { left: 4, right: 386 };
  const MAX =
    PAD * 2 + WIDTHS.reduce((a, b) => a + b) - (VIEW.right - VIEW.left);
  const isStrip = (element: Element) =>
    element.firstElementChild?.getAttribute("role") === "tablist";
  const scrolled = new WeakMap<Element, number>();
  const rect = (left: number, right: number) =>
    ({
      left,
      right,
      x: left,
      width: right - left,
      top: 0,
      bottom: 40,
      y: 0,
      height: 40,
    }) as DOMRect;

  beforeEach(() => {
    vi.spyOn(Element.prototype, "scrollLeft", "get").mockImplementation(
      function (this: Element) {
        return scrolled.get(this) ?? 0;
      },
    );
    vi.spyOn(Element.prototype, "scrollLeft", "set").mockImplementation(
      function (this: Element, value: number) {
        const rtl = this.closest("[dir]")?.getAttribute("dir") === "rtl";
        const [min, max] = rtl ? [-MAX, 0] : [0, MAX];
        scrolled.set(this, Math.min(max, Math.max(min, value)));
      },
    );
    // Tailwind's px-4 on the strip, which jsdom does not compute.
    const computed = window.getComputedStyle;
    vi.spyOn(window, "getComputedStyle").mockImplementation(
      (element, pseudo) => {
        const style = computed(element, pseudo);
        if (!isStrip(element)) return style;
        return new Proxy(style, {
          get: (target, key) =>
            key === "paddingLeft" || key === "paddingRight"
              ? `${PAD}px`
              : typeof Reflect.get(target, key) === "function"
                ? Reflect.get(target, key).bind(target)
                : Reflect.get(target, key),
        });
      },
    );
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function (this: Element) {
        if (isStrip(this)) return rect(VIEW.left, VIEW.right);
        if (this.getAttribute("role") !== "tab") return rect(0, 0);
        const strip = this.closest("[role=tablist]")!.parentElement!;
        const tabs = [...strip.querySelectorAll("[role=tab]")];
        const index = tabs.indexOf(this);
        const before = WIDTHS.slice(0, index).reduce((a, b) => a + b, 0);
        const shift = strip.scrollLeft;
        if (this.closest("[dir]")?.getAttribute("dir") === "rtl") {
          const right = VIEW.right - PAD - before - shift;
          return rect(right - WIDTHS[index]!, right);
        }
        const left = VIEW.left + PAD + before - shift;
        return rect(left, left + WIDTHS[index]!);
      },
    );
  });
  afterEach(() => vi.restoreAllMocks());

  // Direction reaches Radix the way LocalizationProvider passes it.
  const renderTabs = (initialTab: string, dir: "ltr" | "rtl" = "ltr") =>
    render(
      <DirectionProvider dir={dir}>
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={456}
          followingCount={20}
          starredReposCount={5}
          initialTab={initialTab}
        />
      </DirectionProvider>,
    );
  const selected = () => screen.getByRole("tab", { selected: true });
  const expectInsideStrip = (tab: HTMLElement) => {
    const { left, right } = tab.getBoundingClientRect();
    expect(left).toBeGreaterThanOrEqual(VIEW.left);
    expect(right).toBeLessThanOrEqual(VIEW.right);
  };
  const strip = () => screen.getByRole("tablist").parentElement!;

  it.each(["ltr", "rtl"] as const)(
    "brings a deep-linked Followers tab fully into view (%s)",
    (dir) => {
      renderTabs("followers", dir);
      expect(selected()).toHaveTextContent("Followers (456)");
      expectInsideStrip(selected());
      // The strip's far end, past its padding: what scrolling there by hand
      // shows.
      expect(strip().scrollLeft).toBe(dir === "rtl" ? -MAX : MAX);
    },
  );

  it.each(["ltr", "rtl"] as const)(
    "keeps the focused tab inside the strip at both ends of keyboard navigation (%s)",
    async (dir) => {
      const user = userEvent.setup();
      renderTabs("overview", dir);
      screen.getByRole("tab", { name: "Ledgers" }).focus();
      expect(strip().scrollLeft).toBe(0);

      await user.keyboard("{End}");
      expect(selected()).toHaveTextContent("Followers (456)");
      expect(selected()).toHaveFocus();
      expectInsideStrip(selected());

      await user.keyboard("{Home}");
      expect(selected()).toHaveTextContent("Ledgers");
      expect(selected()).toHaveFocus();
      expectInsideStrip(selected());
      expect(strip().scrollLeft).toBe(0);

      // From the first tab the arrow away from the others wraps to the last.
      await user.keyboard(dir === "rtl" ? "{ArrowRight}" : "{ArrowLeft}");
      expect(selected()).toHaveTextContent("Followers (456)");
      expectInsideStrip(selected());
    },
  );

  it("leaves the reader's own scrolling alone", async () => {
    const user = userEvent.setup();
    const { rerender } = renderTabs("overview");
    strip().scrollLeft = 60;
    rerender(
      <DirectionProvider dir="ltr">
        <UserProfileTabs
          username="testuser"
          activities={[]}
          repositories={[]}
          followersCount={457}
          followingCount={20}
          starredReposCount={5}
          initialTab="overview"
        />
      </DirectionProvider>,
    );
    expect(strip().scrollLeft).toBe(60);
    // A tab already in view is selected without moving the strip.
    await user.click(screen.getByRole("tab", { name: /Starred/ }));
    expect(selected()).toHaveTextContent("Starred (5)");
    expect(strip().scrollLeft).toBe(60);
  });
});
