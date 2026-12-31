import { randomUUID } from "node:crypto";
import { USER_NOT_FOUND_HINT } from "@/shared/errors/lookup-hints";
import { assertNoNul } from "@/shared/assert-no-nul";
import { assertUsernameSegment } from "@/shared/ledger-slug";
import { publicAvatarUrl } from "@/shared/gitea-utils";
import { assertHostPage, HOST_PAGE_MAX } from "@/shared/host-page";
import { CACHE_KEYS, TTL, type CacheHelper } from "@/shared/cache";
import type { DbExecutor } from "@/drizzle/drizzle";
import type { IModels } from "@/foundation/models";
import type { IGiteaClientFactory } from "@/foundation/clients/gitea-client-factory";
import { Activity, Repository, User } from "@/features/gitea/client/gitea-api";
import {
  profileLedgerSearch,
  readProfileLedgerSearch,
  type ProfileLedgerArgs,
} from "./profile-ledgers";
import { logger } from "@/shared/logger";
import {
  DomainError,
  InternalServerError,
  NotFoundError,
  ServiceUnavailableError,
} from "@/shared/errors";
import { identityHasCapability, type Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  userResource,
  type IAuthorizationService,
} from "@/server/api/authorization";

const FOLLOW_TIMEOUT_MS = 2_000;
const FOLLOW_LIST_TIMEOUT_MS = 30_000;
const socialLogger = logger.child({ module: "social-follow-list" });
type FollowList = "followers" | "following";

/** Gitea `users/{username}` returns 404 when the account does not exist. */
export function isMissingUserLookupError(error: unknown): boolean {
  return error instanceof Response && error.status === 404;
}

/** The caller reading a profile; undefined for an anonymous read. */
export type ProfileViewer = Pick<
  Identity,
  "userId" | "ledgerScope" | "method" | "scopes" | "capabilities"
>;

/** A profile's website, kept only when it is an http(s) address. */
function webAddress(website: string | undefined): string | undefined {
  if (!website) return website;
  const protocol = URL.parse(website)?.protocol;
  return protocol === "https:" || protocol === "http:" ? website : undefined;
}

/**
 * The caller whose own profile reads may include what only they can see:
 * private ledgers, activity and stars. That takes a credential that can read
 * ledgers. One pinned to one ledger reads every profile, its owner's included,
 * as the public view, because those are account-wide, like the account feed it
 * may not read (w31-routine/447).
 */
function selfViewerId(viewer?: ProfileViewer): string | undefined {
  if (!viewer || viewer.ledgerScope !== undefined) return undefined;
  return identityHasCapability(viewer, "read") ? viewer.userId : undefined;
}

/** The profile shapes this service returns, field for field as the GraphQL classes declare them. */
export interface UserProfile {
  username: string;
  fullName?: string;
  avatarUrl?: string;
  bio?: string;
  location?: string;
  website?: string;
  followersCount: number;
  followingCount: number;
  starredReposCount: number;
  created?: Date;
}

export interface UserActivityFeedItem {
  id: string;
  type: string;
  content: string;
  createdAt: Date;
  repoName?: string;
  repoFullName?: string;
}

export interface UserRepository {
  name: string;
  fullName: string;
  description?: string;
  isPrivate: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface UserRepositoryPage {
  repositories: UserRepository[];
  total: number;
}

export interface PublicUserProfileResponse {
  profile: UserProfile;
  isFollowing?: boolean;
  activities: UserActivityFeedItem[];
  repositories: UserRepository[];
}

export interface FollowUserResponse {
  success: boolean;
  isFollowing?: boolean;
  message?: string;
}

export interface UserListItem {
  username: string;
  fullName?: string;
  avatarUrl?: string;
  bio?: string;
}

export interface UserListResponse {
  users: UserListItem[];
  total: number;
}

export interface RepositoryListItem {
  name: string;
  fullName: string;
  description?: string;
  isPrivate: boolean;
  updatedAt: Date;
  starsCount?: number;
}

export interface RepositoryListResponse {
  repositories: RepositoryListItem[];
  total: number;
}

export interface IUserProfileService {
  getUserProfile(
    username: string,
    viewer?: ProfileViewer,
  ): Promise<PublicUserProfileResponse>;
  getUserRepositories(
    username: string,
    args?: ProfileLedgerArgs,
    viewer?: ProfileViewer,
  ): Promise<UserRepositoryPage>;
  followUser(username: string, identity: Identity): Promise<FollowUserResponse>;
  ensureFollowing(username: string, identity: Identity): Promise<void>;
  unfollowUser(
    username: string,
    identity: Identity,
  ): Promise<FollowUserResponse>;
  getUserFollowers(
    username: string,
    page?: number,
    limit?: number,
  ): Promise<UserListResponse>;
  getUserFollowing(
    username: string,
    page?: number,
    limit?: number,
  ): Promise<UserListResponse>;
  getUserStarredRepos(
    username: string,
    page?: number,
    limit?: number,
    viewer?: ProfileViewer,
  ): Promise<RepositoryListResponse>;
}

/**
 * Service for user profile operations
 * Handles fetching user data, activities, repositories, and follow/unfollow operations
 */
export class UserProfileService implements IUserProfileService {
  constructor(
    private readonly giteaClientFactory: IGiteaClientFactory,
    private readonly models: Pick<IModels, "user">,
    private readonly db: DbExecutor,
    private readonly authorization: IAuthorizationService,
    private readonly cache: Pick<CacheHelper, "get" | "getOrSet" | "set">,
  ) {}

  /**
   * Get user profile (public - no auth required)
   * Fetches user info, activities, and repositories
   * @param username Username to fetch profile for
   * @returns PublicUserProfileResponse with profile, isFollowing, activities, and repositories
   */
  async getUserProfile(
    username: string,
    viewer?: ProfileViewer,
  ): Promise<PublicUserProfileResponse> {
    const giteaClient = this.giteaClientFactory.getAnonymousApiClient();
    const user = await this.getGiteaUser(username);
    const targetUsername = user.login || username;
    const userId = viewer?.userId;

    // Check if current user is following (if authenticated). Follow lists
    // are public, so a pinned credential keeps this.
    let isFollowing: boolean | undefined;
    if (userId) {
      try {
        const authClient =
          await this.giteaClientFactory.getUserApiClient(userId);
        const followResponse = await authClient.user.userCurrentCheckFollowing(
          targetUsername,
          {
            format: "json",
          },
        );
        // 204 = following, 404 = not following
        isFollowing = followResponse.status === 204;
      } catch {
        // If error (likely 404), user is not following
        isFollowing = false;
      }
    }

    const selfId = await this.ownProfileViewerId(username, viewer);

    // Fetch activities with conditional authentication
    // If user is viewing their own profile, use authenticated client to fetch activities
    // Otherwise, use unauthenticated client which will return empty (activities remain private)
    // NOTE: This is an intentional limit to prevent performance issues.
    // TODO: Add pagination support if users need to see more activities.
    let activities: Activity[] = [];
    try {
      if (selfId) {
        // User is viewing their own profile - use authenticated client
        const authClient =
          await this.giteaClientFactory.getUserApiClient(selfId);
        const activitiesResponse = await authClient.users.userListActivityFeeds(
          targetUsername,
          {
            limit: 20,
          },
          {
            format: "json",
          },
        );
        activities = activitiesResponse.data || [];
      } else {
        // User is viewing someone else's profile OR not authenticated
        // Use unauthenticated client (will return empty - Gitea requires auth for activities)
        const activitiesResponse =
          await giteaClient.users.userListActivityFeeds(
            targetUsername,
            {
              limit: 20,
            },
            {
              format: "json",
            },
          );
        activities = activitiesResponse.data || [];
      }
    } catch (error) {
      logger.error("Failed to fetch activities", { username, error });
      // Return empty array on error - UI will show "No recent activity"
    }

    // The 50 most recently updated repositories the viewer may see: a self-view
    // reads with the owner's client, private repositories included; anyone
    // else reads with the public client. The cap stays (performance), but
    // `users/{username}/repos` lists in creation order, so it kept the 50
    // oldest and hid every ledger created after them (w5/1236).
    let repositories: Repository[] = [];
    try {
      const searchOwnerRepositories = await this.ownerRepositorySearch(
        user,
        selfId,
      );
      const reposResponse = await searchOwnerRepositories({
        sort: "updated",
        order: "desc",
        limit: 50,
      });
      repositories = reposResponse.data?.data || [];
    } catch (error) {
      logger.error("Failed to fetch repositories", { username, error });
      // Return empty array on error - UI will show "No repositories"
    }

    // Transform and return
    return {
      profile: this.transformUserProfile(user),
      isFollowing,
      activities: activities.map((a) => this.transformActivity(a)),
      repositories: repositories.map((r) => this.transformRepository(r)),
    };
  }

  /**
   * One page of a profile's ledgers, searched, sorted and counted across
   * all of them (w3-routine/m70), where the profile read keeps only
   * its 50 most recently updated. Visibility follows the profile read: the
   * owner's own view reads with their client, private ledgers included, and
   * everyone else, a pinned credential included, reads with the public
   * client. Unlike the older social lists, a failed read is an error: an
   * empty page would claim the profile has no ledgers.
   */
  async getUserRepositories(
    username: string,
    args: ProfileLedgerArgs = {},
    viewer?: ProfileViewer,
  ): Promise<UserRepositoryPage> {
    const search = profileLedgerSearch(args);
    const [user, selfId] = await Promise.all([
      this.getGiteaUser(username),
      this.ownProfileViewerId(username, viewer),
    ]);
    try {
      const searchOwnerRepositories = await this.ownerRepositorySearch(
        user,
        selfId,
      );
      const { rows, total } = await readProfileLedgerSearch(
        search,
        async (query, signal) => {
          const response = await searchOwnerRepositories(query, signal);
          const rows = response.data?.data;
          const total = Number(response.headers?.get("X-Total-Count") ?? NaN);
          if (!rows || !Number.isSafeInteger(total) || total < 0) {
            throw new Error("Gitea search returned no rows or no total count");
          }
          return { rows, total };
        },
      );
      return {
        repositories: rows.map((r) => this.transformRepository(r)),
        total,
      };
    } catch (error) {
      logger.error("Failed to search a profile's repositories", {
        username,
        error,
      });
      throw new ServiceUnavailableError("Gitea repository search");
    }
  }

  /**
   * Search the profile owner's own repositories as the viewer
   * may see them: the owner's own view (`selfId`) reads with their client,
   * private repositories included; anyone else reads with the public client.
   */
  private async ownerRepositorySearch(user: User, selfId: string | undefined) {
    // Without `uid` the search covers every owner's repositories.
    if (!user.id) throw new Error("Gitea user has no id");
    const client = selfId
      ? await this.giteaClientFactory.getUserApiClient(selfId)
      : this.giteaClientFactory.getAnonymousApiClient();
    const uid = user.id;
    return (
      query: {
        q?: string;
        includeDesc?: boolean;
        sort: string;
        order: string;
        page?: number;
        limit: number;
      },
      signal?: AbortSignal,
    ) =>
      client.repos.repoSearch(
        { uid, exclusive: true, ...query },
        { format: "json", ...(signal && { signal }) },
      );
  }

  /** The Gitea account behind a profile; NOT_FOUND when there is none. */
  private async getGiteaUser(username: string): Promise<User> {
    assertNoNul(username, "username");
    assertUsernameSegment(username, "username");
    let userResponse;
    try {
      userResponse = await this.giteaClientFactory
        .getAnonymousApiClient()
        .users.userGet(username, { format: "json" });
    } catch (error) {
      if (error instanceof DomainError) throw error;
      if (isMissingUserLookupError(error)) {
        throw new NotFoundError("User", username, USER_NOT_FOUND_HINT);
      }
      logger.error("Error fetching user from Gitea", { username, error });
      throw new InternalServerError(
        "Failed to fetch user from Gitea",
        error instanceof Error ? error : undefined,
      );
    }
    if (!userResponse.data) {
      throw new NotFoundError("User", username, USER_NOT_FOUND_HINT);
    }
    return userResponse.data;
  }

  /**
   * The caller's user ID when they read their own profile with an
   * account-wide credential (`selfViewerId`); otherwise undefined, and the
   * read is the public view.
   */
  private async ownProfileViewerId(
    username: string,
    viewer?: ProfileViewer,
  ): Promise<string | undefined> {
    const userId = selfViewerId(viewer);
    if (!userId) return undefined;
    const current = await this.getCurrentGiteaUsername(userId);
    return current?.toLowerCase() === username.toLowerCase()
      ? userId
      : undefined;
  }

  /**
   * Follow a user (authenticated)
   * @param username Username to follow
   * @returns FollowUserResponse with success status
   */
  async followUser(
    username: string,
    identity: Identity,
  ): Promise<FollowUserResponse> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_CREATE,
      resource: userResource(identity.userId),
    });
    assertUsernameSegment(username, "username");
    try {
      // Get current user to check if they're trying to follow themselves
      const currentUser = await this.models.user.getById(
        this.db,
        identity.userId,
      );
      if (
        currentUser?.ledger_username?.toLowerCase() === username.toLowerCase()
      ) {
        return {
          success: false,
          isFollowing: false,
          message: "You cannot follow yourself",
        };
      }

      const giteaClient = await this.giteaClientFactory.getUserApiClient(
        identity.userId,
      );
      await giteaClient.user.userCurrentPutFollow(username, {
        format: "json",
      });
      await this.invalidateFollowLists(username, currentUser?.ledger_username);

      return {
        success: true,
        isFollowing: true,
        message: `Successfully followed ${username}`,
      };
    } catch (error) {
      logger.error("Failed to follow user", { username, error });
      return {
        success: false,
        isFollowing: undefined,
        message: `Failed to follow ${username}`,
      };
    }
  }

  /** Idempotent follow for onboarding; failures are handled by the workflow. */
  async ensureFollowing(username: string, identity: Identity): Promise<void> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_CREATE,
      resource: userResource(identity.userId),
    });
    assertUsernameSegment(username, "username");
    const currentUser = await this.models.user.getById(
      this.db,
      identity.userId,
    );
    if (currentUser?.ledger_username.toLowerCase() === username.toLowerCase()) {
      return;
    }

    const giteaClient = await this.giteaClientFactory.getUserApiClient(
      identity.userId,
    );
    // Both network requests share a deadline so onboarding cannot hold up auth.
    const signal = AbortSignal.timeout(FOLLOW_TIMEOUT_MS);
    try {
      await giteaClient.user.userCurrentCheckFollowing(username, { signal });
      return;
    } catch (error) {
      // Only a 404 means the follow is missing; outages must not trigger writes.
      if (!(error instanceof Response && error.status === 404)) {
        throw new ServiceUnavailableError("Gitea follow status");
      }
    }

    await giteaClient.user.userCurrentPutFollow(username, { signal });
    await this.invalidateFollowLists(username, currentUser?.ledger_username);
  }

  /**
   * Unfollow a user (authenticated)
   * @param username Username to unfollow
   * @returns FollowUserResponse with success status
   */
  async unfollowUser(
    username: string,
    identity: Identity,
  ): Promise<FollowUserResponse> {
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.USER_SOCIAL_FOLLOW_DELETE,
      resource: userResource(identity.userId),
    });
    assertUsernameSegment(username, "username");
    try {
      const giteaClient = await this.giteaClientFactory.getUserApiClient(
        identity.userId,
      );
      await giteaClient.user.userCurrentDeleteFollow(username, {
        format: "json",
      });
      await this.invalidateFollowLists(
        username,
        await this.getCurrentGiteaUsername(identity.userId),
      );

      return {
        success: true,
        isFollowing: false,
        message: `Successfully unfollowed ${username}`,
      };
    } catch (error) {
      logger.error("Failed to unfollow user", { username, error });
      return {
        success: false,
        isFollowing: true,
        message: `Failed to unfollow ${username}`,
      };
    }
  }

  /**
   * Get user's followers
   * @param username Username to fetch followers for
   * @param page Page number (default: 1)
   * @param limit Items per page (default: 20)
   * @returns UserListResponse with followers
   */
  async getUserFollowers(
    username: string,
    page = 1,
    limit = 20,
  ): Promise<UserListResponse> {
    return this.getFollowPage("followers", username, page, limit);
  }

  /**
   * Get users that this user is following
   * NOTE: Gitea requires authentication to view who a user is following
   * @param username Username to fetch following list for
   * @param page Page number (default: 1)
   * @param limit Items per page (default: 20)
   * @returns UserListResponse with following
   */
  async getUserFollowing(
    username: string,
    page = 1,
    limit = 20,
  ): Promise<UserListResponse> {
    return this.getFollowPage("following", username, page, limit);
  }

  private async getFollowPage(
    kind: FollowList,
    username: string,
    page: number,
    limit: number,
  ): Promise<UserListResponse> {
    assertUsernameSegment(username, "username");
    // Outside the try: a refusal is not an upstream failure (w23-routine/038).
    assertHostPage(page, limit);
    try {
      const revision = await this.cache.get<string>(
        CACHE_KEYS.social.followListRevision(kind, username),
      );
      const snapshot = await this.cache.getOrSet(
        CACHE_KEYS.social.followList(kind, username, revision),
        TTL.MIN_1,
        () => this.readFollowList(kind, username),
      );
      const start = (page - 1) * limit;
      const users = snapshot.slice(start, start + limit);
      return { users, total: users.length };
    } catch (error) {
      socialLogger.error("Failed to fetch social list", { kind, error });
      return { users: [], total: 0 };
    }
  }

  private async readFollowList(kind: FollowList, username: string) {
    const client = this.giteaClientFactory.getAdminApiClient();
    const fetchPage =
      kind === "followers"
        ? client.users.userListFollowers
        : client.users.userListFollowing;
    const signal = AbortSignal.timeout(FOLLOW_LIST_TIMEOUT_MS);
    const users = new Map<string, UserListItem>();
    let expected: number | undefined;
    let rows = 0;

    // Gitea's follow queries have no ORDER BY. Smaller windows can overlap
    // as the database switches plans, so page the sorted list here (w5/1494).
    for (let page = 1; ; page++) {
      const response = await fetchPage(
        username,
        { page, limit: HOST_PAGE_MAX },
        { format: "json", signal },
      );
      const batch = response.data ?? [];
      const count = Number(response.headers?.get("X-Total-Count") ?? NaN);
      if (Number.isSafeInteger(count) && count >= 0) expected = count;
      for (const user of batch) {
        const login = user.login?.toLowerCase();
        if (login && !users.has(login)) {
          users.set(login, this.transformUserListItem(user));
        }
      }
      rows += batch.length;
      if (
        batch.length < HOST_PAGE_MAX ||
        (expected !== undefined && rows >= expected)
      ) {
        break;
      }
    }

    if (expected !== undefined && users.size < expected) {
      socialLogger.warn(
        "Gitea social list has fewer distinct users than reported",
        {
          kind,
          expected,
          distinct: users.size,
        },
      );
    }
    return [...users.keys()].sort().map((login) => users.get(login)!);
  }

  private async invalidateFollowLists(
    followed: string,
    follower: string | null | undefined,
  ): Promise<void> {
    // Rotate the revision so a read that started before the write cannot
    // refill the current list. Revisions outlive the snapshots they replace.
    const revision = randomUUID();
    const keys = [CACHE_KEYS.social.followListRevision("followers", followed)];
    if (follower)
      keys.push(CACHE_KEYS.social.followListRevision("following", follower));
    await Promise.all(
      keys.map((key) => this.cache.set(key, revision, TTL.MIN_5)),
    );
  }

  /**
   * Get user's starred repositories
   * NOTE: Gitea requires authentication to view a user's starred repositories
   * @param username Username to fetch starred repos for
   * @param page Page number (default: 1)
   * @param limit Items per page (default: 20)
   * @returns RepositoryListResponse with starred repos
   */
  async getUserStarredRepos(
    username: string,
    page = 1,
    limit = 20,
    viewer?: ProfileViewer,
  ): Promise<RepositoryListResponse> {
    assertUsernameSegment(username, "username");
    // Outside the try: a refusal is not an upstream failure (w23-routine/038).
    assertHostPage(page, limit);
    try {
      // Gitea lists private stars only to the user themselves, and the admin
      // client never is: a user's own starred private ledger was missing from
      // their Starred list while its star showed filled (w21/130). The
      // caller's own list is read with their credentials; anyone else's, and
      // a pinned credential's own (w31-routine/447), stays the public
      // discovery read.
      const selfId = selfViewerId(viewer);
      const own = selfId
        ? await this.ownGiteaClientFor(selfId, username)
        : null;
      const response = own
        ? await own.user.userCurrentListStarred(
            { page, limit },
            { format: "json" },
          )
        : await this.giteaClientFactory
            .getAdminApiClient()
            .users.userListStarred(
              username,
              { page, limit },
              { format: "json" },
            );

      const repositories = response.data || [];
      return {
        repositories: repositories.map((repo) =>
          this.transformRepositoryListItem(repo),
        ),
        total: repositories.length,
      };
    } catch (error) {
      logger.error("Failed to fetch starred repos", { username, error });
      return { repositories: [], total: 0 };
    }
  }

  /** The viewer's own Gitea client when `username` is the viewer, else null. */
  private async ownGiteaClientFor(viewerUserId: string, username: string) {
    try {
      const client =
        await this.giteaClientFactory.getUserApiClient(viewerUserId);
      const me = await client.user.userGetCurrent({ format: "json" });
      return me.data?.login?.toLowerCase() === username.toLowerCase()
        ? client
        : null;
    } catch {
      return null;
    }
  }

  /**
   * Transform Gitea User to UserProfile GraphQL type
   * @param user Gitea User object
   * @returns UserProfile
   */
  private transformUserProfile(user: User): UserProfile {
    return {
      username: user.login || "",
      fullName: user.full_name,
      avatarUrl: publicAvatarUrl(user.avatar_url),
      bio: user.description,
      location: user.location,
      website: webAddress(user.website),
      followersCount: user.followers_count || 0,
      followingCount: user.following_count || 0,
      starredReposCount: user.starred_repos_count || 0,
      created: user.created ? new Date(user.created) : undefined,
    };
  }

  /**
   * Transform Gitea Activity to UserActivityFeedItem
   * @param activity Gitea Activity object
   * @returns UserActivityFeedItem
   */
  private transformActivity(activity: Activity): UserActivityFeedItem {
    return {
      id: `activity-${activity.id || Math.random()}`,
      type: activity.op_type || "unknown",
      content: this.generateActivityContent(activity),
      createdAt: new Date(activity.created || Date.now()),
      repoName: activity.repo?.name,
      repoFullName: activity.repo?.full_name,
    };
  }

  /**
   * Generate user-friendly content for activity
   * @param activity Gitea Activity object
   * @returns Formatted content string
   */
  private generateActivityContent(activity: Activity): string {
    const repoName = activity.repo?.name || "repository";
    const opType = activity.op_type || "unknown";

    const contentMap: Record<string, string> = {
      create_repo: `Created repository ${repoName}`,
      star_repo: `Starred ${repoName}`,
      commit_repo: `Committed to ${repoName}`,
      create_issue: `Created issue in ${repoName}`,
      create_pull_request: `Created pull request in ${repoName}`,
      merge_pull_request: `Merged pull request in ${repoName}`,
      close_issue: `Closed issue in ${repoName}`,
      comment_issue: `Commented on issue in ${repoName}`,
      comment_pull: `Commented on pull request in ${repoName}`,
      publish_release: `Published release in ${repoName}`,
    };

    return contentMap[opType] || activity.content || `Activity in ${repoName}`;
  }

  /**
   * Transform Gitea Repository to UserRepository
   * @param repo Gitea Repository object
   * @returns UserRepository
   */
  private transformRepository(repo: Repository): UserRepository {
    return {
      name: repo.name || "",
      fullName: repo.full_name || "",
      description: repo.description,
      isPrivate: repo.private || false,
      createdAt: new Date(repo.created_at || Date.now()),
      updatedAt: new Date(repo.updated_at || Date.now()),
    };
  }

  /**
   * Transform Gitea User to UserListItem
   * @param user Gitea User object
   * @returns UserListItem
   */
  private transformUserListItem(user: User): UserListItem {
    return {
      username: user.login || "",
      fullName: user.full_name,
      avatarUrl: publicAvatarUrl(user.avatar_url),
      bio: user.description,
    };
  }

  /**
   * Transform Gitea Repository to RepositoryListItem
   * @param repo Gitea Repository object
   * @returns RepositoryListItem
   */
  private transformRepositoryListItem(repo: Repository): RepositoryListItem {
    return {
      name: repo.name || "",
      fullName: repo.full_name || "",
      description: repo.description,
      isPrivate: repo.private || false,
      updatedAt: new Date(repo.updated_at || Date.now()),
      starsCount: repo.stars_count,
    };
  }

  /**
   * Get the authenticated user's Gitea username if they are logged in
   * @returns Gitea username or null if not authenticated
   */
  private async getCurrentGiteaUsername(
    userId?: string,
  ): Promise<string | null> {
    if (!userId) {
      return null;
    }

    try {
      const user = await this.models.user.getById(this.db, userId);
      if (!user) {
        return null;
      }
      return user.ledger_username;
    } catch {
      // User not found or error fetching user
      return null;
    }
  }
}
