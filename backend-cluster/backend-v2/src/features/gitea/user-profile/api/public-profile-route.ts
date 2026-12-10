import { z } from "@/shared/zod-openapi-setup";
import { anonymousV1Route } from "@/server/rest/v1-route";
import { json } from "@/server/rest/v1-schemas";

export const publicProfileQuery = z.object({ username: z.string() }).strict();
const optionalText = z.string().nullable().optional();
/** A profile repository, as the profile read and the paged ledger read return it. */
export const profileRepository = z.object({
  name: z.string(),
  fullName: z.string(),
  description: optionalText,
  isPrivate: z.boolean(),
  createdAt: z.date(),
  updatedAt: z.date(),
});
const publicProfile = z.object({
  profile: z.object({
    username: z.string(),
    fullName: optionalText,
    avatarUrl: optionalText,
    bio: optionalText,
    location: optionalText,
    website: optionalText,
    followersCount: z.number(),
    followingCount: z.number(),
    starredReposCount: z.number(),
    created: z.date().nullable().optional(),
  }),
  isFollowing: z.boolean().nullable().optional(),
  activities: z.array(
    z.object({
      id: z.string(),
      type: z.string(),
      content: z.string(),
      createdAt: z.date(),
      repoName: optionalText,
      repoFullName: optionalText,
    }),
  ),
  repositories: z.array(profileRepository),
});

export const publicProfileRoute = anonymousV1Route({
  method: "get",
  path: "/api-gateway/v1/social/profile",
  summary: "Read a public user profile",
  description:
    "Profile, activities, and repositories by username. Reading your own profile with an account-wide credential (a session, or an API key or OAuth grant with no ledger restriction) adds your private repositories and activity; a credential pinned to one ledger, other users' profiles and anonymous reads get the public view. Signed-in reads include follow status. Activity/repository lists retain the existing 20/50 limits and fallback behavior; the repositories are the 50 most recently updated. To search, sort or page through all of a profile's ledgers, read GET /api-gateway/v1/social/repositories.",
  query: publicProfileQuery,
  responses: { 200: json("Public profile", publicProfile) },
  handler: async ({ layers }, { query, identity }) =>
    layers.services.userProfile.getUserProfile(query.username, identity),
});
