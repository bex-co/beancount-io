import { z } from "@/shared/zod-openapi-setup";
import { anonymousV1Route } from "@/server/rest/v1-route";
import { intQuery, json } from "@/server/rest/v1-schemas";
import { profileRepository } from "./public-profile-route";
import { HOST_PAGE_MAX } from "@/shared/host-page";
import {
  PROFILE_LEDGER_DOCS as DOCS,
  PROFILE_LEDGER_ORDERS,
  PROFILE_LEDGER_SORTS,
} from "../service/profile-ledgers";

/** The query REST and the MCP resource share; GraphQL takes the same arguments. */
export const profileLedgersQuery = z
  .object({
    username: z.string().describe(DOCS.username),
    q: z.string().optional().describe(DOCS.q),
    sort: z.enum(PROFILE_LEDGER_SORTS).optional().describe(DOCS.sort),
    order: z.enum(PROFILE_LEDGER_ORDERS).optional().describe(DOCS.order),
    page: intQuery({ min: 1 }).optional().describe(DOCS.page),
    limit: intQuery({ min: 1, max: HOST_PAGE_MAX })
      .optional()
      .describe(DOCS.limit),
  })
  .strict();

const profileLedgers = z.object({
  repositories: z.array(profileRepository),
  total: z.number().describe(DOCS.total),
});

export const profileLedgersRoute = anonymousV1Route({
  method: "get",
  path: "/api-gateway/v1/social/repositories",
  summary: "Read a page of a profile's ledgers",
  description: DOCS.read,
  query: profileLedgersQuery,
  pagedRead: "userRepositories",
  responses: { 200: json("A page of a profile's ledgers", profileLedgers) },
  handler: async ({ layers }, { query, identity }) => {
    const { username, ...args } = query;
    return layers.services.userProfile.getUserRepositories(
      username,
      args,
      identity?.userId,
    );
  },
});
