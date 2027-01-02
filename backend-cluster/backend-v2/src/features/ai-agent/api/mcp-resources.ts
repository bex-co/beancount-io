import { pagedResourceContent } from "@/server/api/page-signals";
import { feedQuery } from "@/features/gitea/feed/api/feed-route";
import { suggestCategoriesQuery } from "@/features/llm/api/suggest-categories-route";
import { MAX_SUGGEST_TRANSACTIONS } from "@/features/llm/utils/suggest-categories-cap";
import { tempAssetDownloadQuery } from "@/features/s3/api/temp-asset-routes";
import { ASSET_VIEW_DESCRIPTION } from "@/features/s3/asset-view-description";
import { resolveObjectKey } from "@/features/ledger/utils/object-key-alias";
import {
  BALANCE_SHEET_AS_OF_DESCRIPTION,
  SUMMARY_PRECISION_DESCRIPTION,
} from "@/features/ledger/utils/report-summaries";
import { REPORT_INTERVAL_DESCRIPTION } from "@/features/ledger/utils/report-conversion";
import {
  ACCOUNT_TOTALS_DESCRIPTION,
  SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION,
} from "@/features/ledger/utils/account-filter-description";
import { RELATIVE_TIME_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";
import { WITH_CHILDREN_DESCRIPTION } from "@/features/ledger/utils/with-children-description";
import {
  bankAccountQuery,
  unsyncedTransactionsQuery,
} from "@/features/ledger/api/rest/v1/banks-handler";
import { publicProfileQuery } from "@/features/gitea/user-profile/api/public-profile-route";
import { profileLedgersQuery } from "@/features/gitea/user-profile/api/profile-ledgers-route";
import { PROFILE_LEDGER_DOCS } from "@/features/gitea/user-profile/service/profile-ledgers";
import {
  SOCIAL_READS,
  socialListQuery,
} from "@/features/gitea/user-profile/api/social-read-routes";
import { userProfileQuery } from "@/features/auth/api/account-routes";
import type { UserProfile } from "@/features/auth/service/account-service";
import { featureFlagsQuery } from "@/features/healthz/api/configuration-routes";
import {
  readHealth,
  readFeatureFlags,
} from "@/features/healthz/utils/public-configuration";
import { assetUrlQuery } from "@/features/ledger/api/rest/v1/asset-url-handler";
import { pullRequestNumberQuery } from "@/features/gitea/pull-request/api/pull-request-routes";
import {
  collaboratorListQuery,
  collaboratorPermissionQuery,
} from "@/features/ledger/api/rest/v1/collaborators-handler";
import { COMMIT_READS } from "@/features/gitea/commits/api/commit-reads";
import { JOURNAL_READS } from "@/features/ledger/api/rest/v1/journal-reads";
import {
  fetchStatement,
  statementReadQuery,
  accountsQuerySchema,
} from "@/features/ledger/api/rest/v1/reports-handler";
import { CATALOG_READS } from "@/features/ledger/api/rest/v1/catalog-reads";
import {
  PENDING_ROW_NOTE,
  ROW_CURRENCY_NOTE,
} from "@/features/plaid/utils/plaid-constants";
import { MCP_LEDGER_SIZE_NOTE } from "../tools/ledger-context-tools";
import {
  queryTemplate,
  type QueryResourceTemplate,
} from "./mcp-resource-template";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { type McpRequestContext, resolveMcpLedger } from "./mcp-context";
import { createLedgerId, parseLedgerId } from "@/shared/str";
import { VOCABULARY_READS } from "@/features/ledger/api/rest/v1/vocabulary-handler";
import { LEDGER_OPTIONS_READS } from "@/features/ledger/api/rest/v1/options-handler";
import { ANALYSIS_READS } from "@/features/ledger/api/rest/v1/analysis-handler";
import {
  BadUserInputError,
  NotFoundError,
  OperationNotAllowedError,
} from "@/shared/errors";
import { numberedPage } from "@/shared/page-info";
import type { LedgerArchive } from "@/features/ledger/service/ledger-archive-service";

/**
 * The MCP surface's resource fragment (ADR 0008 D2).
 *
 * Resources exist here for one reason: a tool competes for the model's
 * selection attention and a resource does not. 50 in-scope reads cannot become
 * 50 tools without measurably degrading which tool an agent picks — and they do
 * not have to, because a read is something a client *fetches*, not something a
 * model *decides to do*. That is the line MCP itself draws between the two
 * primitives, and it is the line this fragment follows: reads here, actions in
 * `mcp-tools.ts`.
 *
 * Twenty-one templates: the ledger's vocabulary (w3-routine/m6), its analysis reads
 * (w3-routine/m7), and file contents — the one w3-routine/m5 proved the shape with. The
 * bank-import family follows in w3-routine/m8.
 */

/**
 * `beancount://` rather than `https://`.
 *
 * The spec reserves `https://` for resources a client can fetch on its own,
 * directly from the web. These cannot be: reaching one requires the caller's
 * credential, the per-call ledger authorization below, and this server in the
 * path. Advertising them as `https://` would invite a client to try fetching
 * them itself and get a 401 from somewhere it did not expect.
 */
export const RESOURCE_SCHEME = "beancount";

/** One MCP resource template, described rather than registered — mirrors `McpToolDescriptor`. */
export interface McpResourceDescriptor {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly mimeType: string;
  /** RFC 6570 template. `{owner}/{name}` addresses the ledger, as everywhere else. */
  readonly uriTemplate: string;
  /** Backward-compatible paths that use this resource's reader and gates. */
  readonly uriAliases?: readonly string[];
  readonly queryNames?: readonly string[];
  /**
   * Static per-ledger path emitted into `resources/list` (w2/m27:t004), e.g.
   * `"errors"` for `beancount://{owner}/{name}/errors`. Only for templates
   * with no other required variable: a concrete URI cannot fill `{itemId}`.
   */
  readonly listSegment?: string;
  /**
   * The file template sets this instead: one concrete URI per source file of
   * the credential's ledger, capped (t004).
   */
  readonly listPerSourceFile?: boolean;
  readonly read: (
    toolCtx: McpRequestContext,
    variables: Record<string, string | string[]>,
  ) => Promise<
    | string
    | { blob: string; mimeType: string; _meta?: Record<string, string> }
    | { text: string; mimeType: string; _meta: Record<string, unknown> }
  >;
}

/**
 * The largest archive the MCP resource returns. A resource read answers in one
 * JSON-RPC message, so the archive is held whole in memory — and grows by a
 * third as base64 — where REST streams it. Past this the read is refused and
 * the agent is pointed at the download URL, which streams at any size.
 */
export const MCP_ARCHIVE_BLOB_MAX_BYTES = 8 * 1024 * 1024;
const MCP_ARCHIVE_BLOB_MAX_MIB = MCP_ARCHIVE_BLOB_MAX_BYTES / (1024 * 1024);

/** The archive's bytes, or `undefined` once they pass the blob cap. */
async function readCappedArchive(
  archive: LedgerArchive,
): Promise<Buffer | undefined> {
  if ((archive.contentLength ?? 0) > MCP_ARCHIVE_BLOB_MAX_BYTES) {
    archive.body.destroy();
    return undefined;
  }
  const chunks: Buffer[] = [];
  let size = 0;
  // Leaving the loop early destroys the body, which ends the Gitea request.
  for await (const chunk of archive.body as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > MCP_ARCHIVE_BLOB_MAX_BYTES) return undefined;
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readArchive(
  context: McpRequestContext,
  ledgerId: string,
  archive: string,
) {
  const download = await context.ledgerArchiveService.download({
    identity: context.identity,
    ledgerId,
    archive,
  });
  const bytes = await readCappedArchive(download);
  if (!bytes)
    throw new OperationNotAllowedError(
      "readArchive",
      `${archive} is larger than the ${MCP_ARCHIVE_BLOB_MAX_MIB} MiB an MCP resource returns`,
      `Read \`beancount://${ledgerId}/archive-download-url\` for an HTTP URL that streams the archive at any size. Fetch it with \`Authorization: Bearer\` and the same MCP credential you are using now; it is served under the MCP endpoint, so no other credential is needed.`,
    );
  return {
    blob: bytes.toString("base64"),
    mimeType: download.contentType,
    ...(download.contentDisposition && {
      _meta: { "beancount/contentDisposition": download.contentDisposition },
    }),
  };
}

/**
 * The ledger id a read applies to.
 *
 * The template carries `{owner}/{name}` even though a pinned credential already
 * names one ledger, because ADR 0007 D11 lets a credential reach several and a
 * URI that omitted the ledger could not say which. A pin still wins: naming a
 * different ledger is refused here rather than passed through to be authorized,
 * so a pinned credential cannot be widened by a URI.
 */
function resolveLedgerId(
  toolCtx: McpRequestContext,
  variables: Record<string, string | string[]>,
): string {
  const owner = String(variables.owner ?? "");
  const name = String(variables.name ?? "");
  const requested = createLedgerId(owner, name);
  return resolveMcpLedger(toolCtx, requested);
}

/** `payee-accounts` → `ledgerPayeeAccounts`: the path segment, camel-cased. */
function ledgerResourceName(segment: string): string {
  return `ledger${segment
    .split("-")
    .map((part) => part[0].toUpperCase() + part.slice(1))
    .join("")}`;
}

/**
 * The ledger-vocabulary reads, as templates.
 *
 * Built from the *same* `VOCABULARY_READS` list the v1 REST routes are built
 * from, so the two surfaces cannot answer differently: there is one list, one
 * service call per entry, and two adapters. Writing them out again here
 * would be one chance per read for the surfaces to drift, and the drift would be
 * invisible because each side has its own tests (ADR 0008 D5).
 */
/**
 * The vocabulary reads enumerated in `resources/list` (w2/m27:t004): the ones
 * every audit agent looked for first. The rest stay template-only — a concrete
 * URI for every vocabulary on every ledger would be listing noise.
 */
const LISTED_VOCABULARY: ReadonlySet<string> = new Set(["errors", "payees"]);

const vocabularyResources: readonly McpResourceDescriptor[] =
  VOCABULARY_READS.map((read) => ({
    name: ledgerResourceName(read.segment),
    title: read.summary,
    description: read.description,
    mimeType: "application/json",
    ...(read.query && { queryNames: Object.keys(read.query.shape) }),
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}`,
    ...(LISTED_VOCABULARY.has(read.segment)
      ? { listSegment: read.segment }
      : {}),
    read: async (toolCtx, variables) => {
      const ledgerId = resolveLedgerId(toolCtx, variables);
      const { owner: _owner, name: _name, ...query } = variables;
      const parsed: Record<string, unknown> = read.query?.parse(query) ?? {};
      // A list that can outgrow an agent's context reads one page when no
      // `limit` is sent (w31-routine/470), as the plaintext journal does.
      const applied =
        read.mcpDefaultLimit !== undefined && parsed.limit === undefined
          ? { ...parsed, limit: read.mcpDefaultLimit }
          : parsed;
      // The same service instance the REST route calls — `read.fetch` takes the
      // service rather than a surface's wrapper around it, so neither side has
      // to fake the other's shape.
      const result = await read.fetch(toolCtx.services.ledgerData, {
        ledgerId,
        identity: toolCtx.identity,
        ...applied,
      });
      return pagedResourceContent(
        ledgerResourceName(read.segment),
        applied,
        result,
      );
    },
  }));

/** What a template says of one argument. */
function argumentHint(name: string, description: string): string {
  return `\`${name}\`: ${description}`;
}

/**
 * A template has no per-parameter descriptions, so a read that takes
 * `interval` says what it accepts in its own: REST states it on the query
 * parameter and GraphQL on the argument (w31-routine/222).
 */
const INTERVAL_HINT = argumentHint("interval", REPORT_INTERVAL_DESCRIPTION);

/**
 * The analysis reads, as templates (w3-routine/m7).
 *
 * Same construction as the vocabulary ones and the same reason: one
 * `ANALYSIS_READS` list, two adapters.
 *
 * Arguments outside the canonical path use RFC 6570 query expansions matched
 * by the MCP adapter. Existing path aliases reach the same reader.
 * The same Zod query schema validates REST and MCP inputs before domain work.
 */
const analysisResources: readonly McpResourceDescriptor[] = ANALYSIS_READS.map(
  (read) => {
    const description = [
      read.mcpDescription ?? read.description,
      ...Object.entries(read.mcpArguments ?? {}).map(([name, text]) =>
        argumentHint(name, text),
      ),
      ...("interval" in read.query.shape ? [INTERVAL_HINT] : []),
    ].join(" ");
    return {
      name: ledgerResourceName(read.segment),
      title: read.mcpSummary ?? read.summary,
      description,
      mimeType: "application/json",
      uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}${read.uriPath}`,
      ...(read.uriPathAliases && {
        uriAliases: read.uriPathAliases.map(
          (path) =>
            `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}${path}`,
        ),
      }),
      queryNames: Object.keys(read.query.shape).filter(
        (name) =>
          !read.uriPath.includes(`{${name}}`) &&
          !read.mcpOmitQueryNames?.includes(name),
      ),
      read: async (toolCtx, variables) => {
        const ledgerId = resolveLedgerId(toolCtx, variables);
        // The path variable arrives here alongside `owner`/`name`, and the
        // services read it from `query` — so a path parameter and its REST
        // query-string twin land in the same place. RFC 6570 hands a variable
        // back as a string or a list; a repeated one collapses to its first
        // value rather than reaching the service as an array it would mishandle.
        const query = read.query.parse(
          Object.fromEntries(
            Object.entries(variables)
              .filter(([key]) => key !== "owner" && key !== "name")
              .map(([key, value]) => [
                key,
                Array.isArray(value) ? value[0] : value,
              ]),
          ),
        ) as Record<string, string | undefined>;
        // The same service objects the REST route passes: `fetch` takes the
        // services it uses, not a surface's wrapper around them.
        const result = await read.fetch(toolCtx.services, {
          ledgerId,
          identity: toolCtx.identity,
          query,
        });
        return JSON.stringify(
          read.mcpProject ? read.mcpProject(result) : result,
        );
      },
    };
  },
);

/**
 * The bank reads, as templates (w3-routine/m8).
 *
 * Hand-written rather than derived from a shared list, because unlike the
 * ledger families these do not share one service signature — some take an item
 * id, some an account filter, and two reach a different service. A list built
 * to paper over that would hide the difference rather than remove it.
 */
const bankResources: readonly McpResourceDescriptor[] = [
  {
    name: "bankList",
    title: "Linked Banks",
    description:
      "Every bank connection linked to this ledger, with its status and its newest sync.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/banks`,
    read: async (ctx, vars) =>
      JSON.stringify(
        await ctx.services.plaidItem.getItems(
          ctx.identity,
          resolveLedgerId(ctx, vars),
        ),
      ),
  },
  {
    name: "bank",
    title: "One Linked Bank",
    description:
      "Status, institution details and newest sync for a single bank connection, with what unlinking it would delete and where else the bank may stop then.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/banks/{itemId}`,
    read: async (ctx, vars) =>
      JSON.stringify(
        await ctx.services.plaidItem.getItem(
          ctx.identity,
          String(vars.itemId ?? ""),
          resolveLedgerId(ctx, vars),
        ),
      ),
  },
  {
    name: "bankAccountsForItem",
    title: "A Bank's Accounts",
    description: "The accounts one bank connection shares.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/banks/{itemId}/accounts`,
    read: async (ctx, vars) =>
      JSON.stringify(
        await ctx.services.plaidItem.getAccounts(
          ctx.identity,
          String(vars.itemId ?? ""),
          resolveLedgerId(ctx, vars),
        ),
      ),
  },
  {
    name: "bankAccounts",
    title: "All Bank Accounts",
    description:
      "Accounts across every linked bank, with their institution and ledger-account mapping.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/bank-accounts`,
    read: async (ctx, vars) =>
      JSON.stringify(
        await ctx.services.plaidItem.getAccountsForLedger(
          ctx.identity,
          resolveLedgerId(ctx, vars),
        ),
      ),
  },
  {
    name: "bankUnsyncedTransactions",
    title: "Transactions Not Yet In The Ledger",
    description:
      "Transactions pulled from a bank that have not been written into the ledger — what `importStagedBankTransactions` writes. " +
      `${ROW_CURRENCY_NOTE} ${PENDING_ROW_NOTE}`,
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/bank-transactions/unsynced`,
    queryNames: Object.keys(unsyncedTransactionsQuery.shape),
    read: async (ctx, { owner, name, ...query }) => {
      const parsed = unsyncedTransactionsQuery.parse(query);
      return pagedResourceContent(
        "bankUnsyncedTransactions",
        parsed,
        await ctx.services.plaidItem.getUnsyncedTransactions(
          ctx.identity,
          parsed.accountId,
          resolveLedgerId(ctx, { owner, name }),
          { page: parsed.page, limit: parsed.limit },
        ),
      );
    },
  },
  {
    name: "bankSuggestedCategories",
    title: "Suggested Categories For Unsynced Transactions",
    description:
      "An AI guess at a ledger account for each staged transaction, chosen from the ledger's open accounts: `{rowIndex, transactionId, targetAccount, confidence, source, reasoning?}`. Pair each with its row by `transactionId`, the id `importStagedBankTransactions` takes. Counts against your AI allowance; a spent allowance is refused with `RESOURCE_LIMIT_REACHED`. Requires ledger-content read, bank-connection read, and AI-use authority.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/bank-transactions/suggested-categories`,
    queryNames: Object.keys(bankAccountQuery.shape),
    read: async (ctx, { owner, name, ...query }) =>
      JSON.stringify(
        await ctx.services.plaidItem.suggestCategories(
          ctx.identity,
          resolveLedgerId(ctx, { owner, name }),
          bankAccountQuery.parse(query).accountId,
        ),
      ),
  },
  {
    name: "bankSuggestedMapping",
    title: "Suggested Ledger Account Per Bank Account",
    description:
      "Which ledger account each of a bank's accounts most likely corresponds to, as an AI guess. Counts against your AI allowance; a spent allowance is refused with `RESOURCE_LIMIT_REACHED`. Requires ledger-content read, bank-connection read, and AI-use authority.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/banks/{itemId}/suggested-mapping`,
    read: async (ctx, vars) =>
      JSON.stringify(
        await ctx.services.plaidItem.suggestAccountMapping(
          ctx.identity,
          resolveLedgerId(ctx, vars),
          String(vars.itemId ?? ""),
        ),
      ),
  },
];

/**
 * Query keys that make a journal read a subtype-filtered read (w23-routine/142).
 * A template promises the subtype sentence exactly when its query takes
 * one of these; `journal` and `account-journal` do, `plaintext-journal`
 * (paging without subtypes) and `source-files` (no params) do not.
 */
const SUBTYPE_QUERY_KEYS = [
  "directiveTypes",
  "transactionSubtypes",
  "documentSubtypes",
  "customSubtypes",
] as const;

/**
 * A template has no per-parameter descriptions, so every read that takes
 * `time` says in its own which date the relative words resolve against, as
 * REST says on the query parameter and GraphQL on the argument (w31-routine/339).
 */
const TIME_HINT = argumentHint("time", RELATIVE_TIME_DESCRIPTION);

/**
 * Likewise the account journal says in its own what a missing `with_children`
 * does, as REST says on the query parameter and GraphQL on the input field
 * (w31-routine/426).
 */
const WITH_CHILDREN_HINT = argumentHint(
  "with_children",
  WITH_CHILDREN_DESCRIPTION,
);

/** Likewise what the statements count under `account` (w31-routine/673). */
const ACCOUNT_HINT = argumentHint("account", ACCOUNT_TOTALS_DESCRIPTION);

const withTimeHint = (
  descriptor: McpResourceDescriptor,
): McpResourceDescriptor =>
  descriptor.queryNames?.includes("time")
    ? { ...descriptor, description: `${descriptor.description} ${TIME_HINT}` }
    : descriptor;

/**
 * The account profile without its plan fields. Plan tiers and usage against a
 * plan limit stay off MCP (ADR 019, 2026-10-09 amendment): OpenAI's app
 * guidelines forbid an app to display subscription plans, and when the text is
 * ambiguous, refusal is assumed. REST and GraphQL keep them for the dashboard
 * (w31-routine/388).
 */
function withoutPlan({
  tier: _tier,
  limits: _limits,
  hasEverSubscribed: _hasEverSubscribed,
  ...profile
}: UserProfile): Omit<UserProfile, "tier" | "limits" | "hasEverSubscribed"> {
  return profile;
}

/**
 * The feature flags MCP serves. The store purchase switches
 * (`appStorePurchase`, `googlePlayPurchase`) say whether an app may sell a
 * plan, so they stay off MCP under the same plan rule; REST and GraphQL keep
 * them for the apps (w31-routine/649). A new flag reaches MCP only when added
 * here.
 */
const MCP_FEATURE_FLAGS = [
  "spendingReportSubscription",
  "emailDelivery",
  "selfHost",
] as const;

const RESOURCE_DESCRIPTORS: readonly McpResourceDescriptor[] = [
  {
    name: "transactionCategorySuggestions",
    title: "Transaction Category Suggestions",
    description: `Suggest a target account for each supplied transaction using the ledger's open accounts and recent history. transactions is a JSON-encoded array of {rowIndex, date, payee, description, amount}, at least 1 and at most ${MAX_SUGGEST_TRANSACTIONS} per read; split a larger import into several reads. Requires assisted-categorization authority and consumes AI quota.`,
    uriTemplate: "beancount://{owner}/{name}/import/suggest-categories",
    queryNames: Object.keys(suggestCategoriesQuery.shape),
    mimeType: "application/json",
    read: async (context, { owner, name, ...query }) =>
      JSON.stringify(
        await context.llmService.suggestCategories(
          context.identity,
          resolveLedgerId(context, { owner, name }),
          suggestCategoriesQuery.parse(query).transactions,
          context.platform,
        ),
      ),
  },
  {
    name: "tempAssetDownloadUrl",
    title: "Temporary Asset Download URL",
    description: `Presign a download for an objectKey owned by the current user. Returns downloadUrl and expiresIn in seconds. Foreign, malformed, and permanent object keys are refused. ${ASSET_VIEW_DESCRIPTION}`,
    uriTemplate: "beancount://temp-assets/download-url",
    queryNames: Object.keys(tempAssetDownloadQuery.shape),
    mimeType: "application/json",
    read: async (context, variables) =>
      JSON.stringify(
        await context.assetStorage.generateTempDownloadUrl(
          context.identity,
          resolveObjectKey(tempAssetDownloadQuery.parse(variables)),
        ),
      ),
  },
  {
    name: "publicUserProfile",
    title: "Public user profile",
    description:
      "Profile, activities, and repositories for username. Your own profile read with an account-wide credential adds your private repositories and activity; a credential pinned to one ledger and other usernames get the public view. The repositories are the 50 most recently updated; to search, sort or page through all of them, read beancount://social/repositories.",
    uriTemplate: "beancount://social/profile",
    queryNames: Object.keys(publicProfileQuery.shape),
    mimeType: "application/json",
    read: async (context, variables) => {
      const { username } = publicProfileQuery.parse(variables);
      return JSON.stringify(
        await context.socialService.getUserProfile(username, context.identity),
      );
    },
  },
  {
    name: "userRepositories",
    title: "A profile's ledgers",
    description: PROFILE_LEDGER_DOCS.read,
    uriTemplate: "beancount://social/repositories",
    queryNames: Object.keys(profileLedgersQuery.shape),
    mimeType: "application/json",
    read: async (context, variables) => {
      const { username, ...args } = profileLedgersQuery.parse(variables);
      return pagedResourceContent(
        "userRepositories",
        args,
        await context.socialService.getUserRepositories(
          username,
          args,
          context.identity,
        ),
      );
    },
  },
  ...SOCIAL_READS.map(
    (read): McpResourceDescriptor => ({
      name: read.name,
      title: read.path,
      description:
        "Public social discovery. page defaults to 1 and limit to 20; total is the page size. Upstream failure returns an empty page.",
      uriTemplate: `beancount://social/${read.path}`,
      queryNames: Object.keys(socialListQuery.shape),
      mimeType: "application/json",
      read: async (context, variables) => {
        const { username, page, limit } = socialListQuery.parse(variables);
        return pagedResourceContent(
          read.name,
          { page, limit },
          await context.socialService[read.method](
            username,
            page,
            limit,
            context.identity,
          ),
        );
      },
    }),
  ),
  {
    name: "getFeed",
    title: "Your activity feed",
    description:
      "Read your merged blog, release, and ledger activity. Requires a session or account-wide OAuth credential with ledger.read.",
    uriTemplate: "beancount://account/feed",
    queryNames: Object.keys(feedQuery.shape),
    mimeType: "application/json",
    read: async (context, variables) => {
      const query = feedQuery.parse(variables);
      return pagedResourceContent(
        "getFeed",
        query,
        await context.feedService.getFeed(query, context.identity),
      );
    },
  },
  {
    name: "userProfile",
    title: "Your profile",
    description:
      "Read your account profile. An explicit userId must be your own user ID.",
    uriTemplate: "beancount://account/profile",
    queryNames: Object.keys(userProfileQuery.shape),
    mimeType: "application/json",
    read: async (context, variables) => {
      const { userId } = userProfileQuery.parse(variables);
      const profile = await context.accountService.getUserProfile(
        context.identity,
        userId ?? context.identity.userId,
      );
      return JSON.stringify(profile && withoutPlan(profile));
    },
  },
  {
    name: "health",
    title: "Application health",
    description:
      "Public application health probe; not a dependency readiness check.",
    uriTemplate: "beancount://configuration/health",
    mimeType: "application/json",
    read: async () => JSON.stringify(await readHealth()),
  },
  {
    name: "featureFlags",
    title: "Feature flags",
    description:
      "Public static feature configuration. The legacy userId does not affect the result.",
    uriTemplate: "beancount://configuration/feature-flags",
    queryNames: Object.keys(featureFlagsQuery.shape),
    mimeType: "application/json",
    read: async (_ctx, variables) => {
      featureFlagsQuery.parse(variables);
      const flags = await readFeatureFlags();
      return JSON.stringify(
        Object.fromEntries(
          MCP_FEATURE_FLAGS.map((name) => [name, flags[name]]),
        ),
      );
    },
  },
  {
    name: "ledgerArchive",
    title: "Ledger Archive",
    description: `Download archive bytes as an MCP base64 blob, up to ${MCP_ARCHIVE_BLOB_MAX_MIB} MiB. \`archive\` is a Git reference and its format, \`<ref>.zip\` or \`<ref>.tar.gz\` (for example \`main.zip\`), as on REST. A larger archive is refused; read \`beancount://{owner}/{name}/archive-download-url\` for an HTTP URL that streams it at any size with the same MCP credential. Every call rechecks ledger read authority and spends the shared archive-download budget.`,
    mimeType: "application/octet-stream",
    uriTemplate: "beancount://{owner}/{name}/archive/{archive}",
    read: async (context, variables) =>
      readArchive(
        context,
        resolveLedgerId(context, variables),
        String(variables.archive),
      ),
  },
  {
    name: "ledgerAssetDownloadUrl",
    title: "Ledger Asset Download URL",
    description: `Issue a presigned asset URL after resolving ledgerRepoId and checking current file-read authority. filename is relative to the repository's asset directory. The service enforces any credential ledger pin. ${ASSET_VIEW_DESCRIPTION}`,
    mimeType: "application/json",
    uriTemplate: "beancount://assets/download-url",
    queryNames: Object.keys(assetUrlQuery.shape),
    read: async (context, query) => {
      const args = assetUrlQuery.parse(query);
      return JSON.stringify({
        downloadUrl: await context.ledgerAssetService.getAssetDownloadUrl(
          args.ledgerRepoId,
          args.filename,
          context.identity,
        ),
      });
    },
  },
  {
    name: "ledgerArchiveDownloadUrl",
    title: "Ledger Archive Download URL",
    description:
      "Get the authenticated HTTP URL for main.zip. It is served under the MCP endpoint: fetch it with `Authorization: Bearer` and the same MCP credential, at any archive size. No credential is embedded in the URL. This resource discovers a URL and does not deliver archive bytes.",
    mimeType: "application/json",
    uriTemplate: "beancount://{owner}/{name}/archive-download-url",
    read: async (context, variables) =>
      JSON.stringify({
        downloadUrl:
          await context.ledgerAssetService.getLedgerArchiveDownloadUrl(
            resolveLedgerId(context, variables),
            context.identity,
            { mcp: true },
          ),
      }),
  },
  {
    name: "pullRequestDetails",
    title: "Pull Request Details",
    description:
      "Read pull request metadata, file statistics, and diff with current repository read authority.",
    mimeType: "application/json",
    uriTemplate: "beancount://{owner}/{name}/pull-request",
    queryNames: Object.keys(pullRequestNumberQuery.shape),
    read: async (context, { owner, name, ...query }) => {
      const { ledgerOwner, ledgerName } = parseLedgerId(
        resolveLedgerId(context, { owner, name }),
      );
      return JSON.stringify(
        await context.pullRequestWorkflow.getPullRequestDetails(
          ledgerOwner,
          ledgerName,
          pullRequestNumberQuery.parse(query).prNumber,
          context.identity,
        ),
      );
    },
  },
  {
    name: "ledgerCollaborators",
    title: "Ledger Collaborators",
    description:
      "List ledger collaborators and permissions. Requires ledger.admin and current collaborator-inspection authority. Defaults to page 1, limit 10.",
    mimeType: "application/json",
    uriTemplate: "beancount://{owner}/{name}/collaborators",
    queryNames: Object.keys(collaboratorListQuery.shape),
    read: async (context, { owner, name, ...query }) => {
      const parsed = collaboratorListQuery.parse(query);
      return pagedResourceContent(
        "ledgerCollaborators",
        parsed,
        await context.collaboratorsWorkflow.listCollaborators({
          identity: context.identity,
          ledgerId: resolveLedgerId(context, { owner, name }),
          ...parsed,
        }),
      );
    },
  },
  {
    name: "ledgerCollaboratorPermission",
    title: "Ledger Collaborator Permission",
    description:
      "Read one collaborator's permission and user information. Requires collaborator username, ledger.admin, and current collaborator-inspection authority.",
    mimeType: "application/json",
    uriTemplate: "beancount://{owner}/{name}/collaborators/permission",
    queryNames: Object.keys(collaboratorPermissionQuery.shape),
    read: async (context, { owner, name, ...query }) =>
      JSON.stringify(
        await context.collaboratorsWorkflow.getCollaboratorPermission({
          identity: context.identity,
          ledgerId: resolveLedgerId(context, { owner, name }),
          ...collaboratorPermissionQuery.parse(query),
        }),
      ),
  },
  ...COMMIT_READS.map(
    (read): McpResourceDescriptor => ({
      name: read.name,
      title: read.summary,
      description: read.summary,
      mimeType: "application/json",
      uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}`,
      queryNames: Object.keys(read.query.shape),
      read: async (context, variables) => {
        const { owner: _owner, name: _name, ...query } = variables;
        const parsed = read.query.parse(query);
        return pagedResourceContent(
          read.name,
          parsed,
          await read.fetch(
            {
              commits: context.commitsService,
              ledgerRepo: context.services.ledgerRepo,
            },
            {
              identity: context.identity,
              ledgerId: resolveLedgerId(context, variables),
              query: parsed,
            },
          ),
        );
      },
    }),
  ),
  ...JOURNAL_READS.map((read): McpResourceDescriptor => {
    // The subtype sentence rides only reads whose query takes one (w23-routine/142):
    // source-files takes no params and plaintext-journal takes paging
    // without subtypes, so the unconditional sentence lied on both.
    const takesSubtypeFilters = SUBTYPE_QUERY_KEYS.some(
      (key) => key in read.query.shape,
    );
    const described = "description" in read ? read.description : read.summary;
    const subtyped = takesSubtypeFilters
      ? `${described}. Subtype filters are JSON-encoded string arrays. Each narrows only its own directive family and passes other families through — combine with directiveTypes to restrict the families returned.`
      : described;
    return {
      name: read.name,
      title: read.summary,
      description:
        "with_children" in read.query.shape
          ? `${subtyped} ${WITH_CHILDREN_HINT}`
          : subtyped,
      mimeType: "application/json",
      uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}`,
      // The one journal read enumerated in `resources/list` (w2/m27:t004):
      // clients that enumerate concrete resources need the source-file list
      // without first knowing it exists.
      ...(read.segment === "source-files" ? { listSegment: read.segment } : {}),
      queryNames: Object.keys(read.query.shape),
      read: async (context, variables) => {
        const { owner: _owner, name: _name, ...query } = variables;
        const parsed = read.query.parse(query);
        const applied =
          "mcpDefaultLimit" in read && parsed.limit === undefined
            ? { ...parsed, limit: read.mcpDefaultLimit }
            : parsed;
        const result = await read.fetch(context.services, {
          identity: context.identity,
          ledgerId: resolveLedgerId(context, variables),
          query: applied,
        });
        return pagedResourceContent(read.name, applied, result);
      },
    };
  }),
  ...(["income-statement", "balance-sheet"] as const).map(
    (statement): McpResourceDescriptor => ({
      name:
        statement === "balance-sheet"
          ? "ledgerBalanceSheet"
          : "ledgerIncomeStatement",
      title:
        statement === "balance-sheet" ? "Balance Sheet" : "Income Statement",
      description: `${
        statement === "balance-sheet"
          ? `Balance sheet with report-only current earnings in equity and its interval series under the configured account names. Accepts account, filter, time, conversion, interval, and shape; returns the same structured data as REST. ${BALANCE_SHEET_AS_OF_DESCRIPTION}`
          : "Financial statement with account, filter, time, conversion, interval, and shape parameters. Returns the same structured data as REST."
      } ${SUMMARY_UNKNOWN_ACCOUNT_DESCRIPTION} ${SUMMARY_PRECISION_DESCRIPTION} ${ACCOUNT_HINT} ${INTERVAL_HINT}`,
      mimeType: "application/json",
      uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/statements/${statement}`,
      listSegment: `statements/${statement}`,
      queryNames: Object.keys(statementReadQuery.shape),
      read: async (context, variables) => {
        const { owner: _owner, name: _name, ...query } = variables;
        // The same seam the REST route calls, so `shape` cannot mean two
        // different things on the two surfaces (w2/m28:t002).
        return JSON.stringify(
          await fetchStatement(context.services, {
            ledgerId: resolveLedgerId(context, variables),
            identity: context.identity,
            statement,
            query: statementReadQuery.parse(query),
          }),
        );
      },
    }),
  ),
  {
    name: "ledgerAccounts",
    title: "Ledger Accounts",
    description:
      "Account names, optionally restricted to open or closed accounts.",
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/accounts`,
    listSegment: "accounts",
    queryNames: Object.keys(accountsQuerySchema.shape),
    read: async (context, variables) => {
      const { ledgerOwner: owner, ledgerName: name } = parseLedgerId(
        resolveLedgerId(context, variables),
      );
      const { status } = accountsQuerySchema.parse({
        status: variables.status,
      });
      return JSON.stringify(
        await context.services.ledgerAccount.getAccounts(
          owner,
          name,
          status,
          context.identity,
        ),
      );
    },
  },
  ...LEDGER_OPTIONS_READS.map(
    (read): McpResourceDescriptor => ({
      name: ledgerResourceName(read.segment),
      title: read.summary,
      description: read.description,
      mimeType: "application/json",
      uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/${read.segment}`,
      read: async (context, variables) =>
        JSON.stringify(
          await read.fetch(context.ledgerWorkflow, {
            ledgerId: resolveLedgerId(context, variables),
            identity: context.identity,
          }),
        ),
    }),
  ),
  ...CATALOG_READS.map(
    (read): McpResourceDescriptor => ({
      name: read.name,
      title: read.summary,
      description: `${read.summary}. ${MCP_LEDGER_SIZE_NOTE}`,
      mimeType: "application/json",
      uriTemplate: `${RESOURCE_SCHEME}://catalog/ledgers${read.segment ? `/${read.segment}` : ""}`,
      queryNames: Object.keys(read.query.shape),
      read: async (context, variables) => {
        const parsed = read.query.parse(variables);
        return pagedResourceContent(
          read.name,
          parsed,
          await read.fetch(context.ledgerWorkflow, context.identity, parsed),
        );
      },
    }),
  ),
  {
    name: "ledgerMetadata",
    title: "Ledger Metadata",
    description: `Read ledger metadata, visibility, repository URLs, caller permissions, and whether the caller has starred it (isStarred). ${MCP_LEDGER_SIZE_NOTE}`,
    mimeType: "application/json",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/metadata`,
    listSegment: "metadata",
    read: async (context, variables) =>
      JSON.stringify(
        await context.ledgerWorkflow.getLedgerMetadata({
          identity: context.identity,
          ledgerId: resolveLedgerId(context, variables),
        }),
      ),
  },
  ...vocabularyResources,
  ...analysisResources,
  ...bankResources,
  {
    name: "ledgerFile",
    title: "Ledger File Contents",
    description:
      "The text of one file in the ledger repository, addressed by its path. Reading it needs no tool call, so an agent can pull a file into context without spending a tool slot.",
    mimeType: "text/plain",
    uriTemplate: `${RESOURCE_SCHEME}://{owner}/{name}/files/{+path}`,
    listPerSourceFile: true,
    read: async (toolCtx, variables) => {
      const ledgerId = resolveLedgerId(toolCtx, variables);
      const path = String(variables.path ?? "");
      // The same service the `readLedgerFiles` tool and the GraphQL resolver
      // call. Two adapters over one service, so they cannot drift — and its
      // `authorizeLedger` runs on this read, not once at listing time, which is
      // what makes a revoked grant bite on the very next fetch (ADR 0007 D5).
      const [file] = await toolCtx.services.ledgerRepo.getFilesContent({
        ledgerId,
        identity: toolCtx.identity,
        paths: [path],
      });
      if (!file)
        throw new NotFoundError(
          `File in ${ledgerId}`,
          path,
          "List what exists first: `listLedgerFiles`, or the `beancount://{owner}/{name}/source-files` resource.",
        );
      return file.content;
    },
  },
];

/** The resource fragment: every template this feature contributes to the registry. */
export const MCP_RESOURCES: readonly McpResourceDescriptor[] =
  RESOURCE_DESCRIPTORS.map(withTimeHint);

/** One concrete entry for `resources/list`. */
interface ListedMcpResource {
  /** The descriptor it was enumerated from; `resources/list` groups by it. */
  readonly template: string;
  readonly uri: string;
  readonly title: string;
  readonly mimeType: string;
}

/** Source-file entries per ledger are capped: this is discovery, not a crawl. */
export const MAX_LISTED_SOURCE_FILES = 100;

/**
 * Ledgers per `resources/list` page (w31-routine/472). A page is bounded by
 * ledgers because their source files are read one ledger after another.
 */
export const LEDGERS_PER_RESOURCE_PAGE = 20;

/** One `resources/list` page, with the cursor of the next when one may follow. */
interface ListedMcpResourcePage {
  readonly resources: readonly ListedMcpResource[];
  readonly nextCursor?: string;
}

/**
 * The opaque `resources/list` cursor: the catalog page it continues from and
 * the page size it was issued with, so a cursor never names another boundary.
 */
const resourceCursorFor = (page: number): string =>
  Buffer.from(
    JSON.stringify({ page, limit: LEDGERS_PER_RESOURCE_PAGE }),
  ).toString("base64url");

/**
 * The catalog page a `resources/list` cursor continues from; no cursor is the
 * first page. A cursor this server would not have issued is refused rather
 * than read as the first page again (w31-routine/472).
 */
export function resourceListPage(cursor: string | undefined): number {
  if (cursor === undefined) return 1;
  let page: unknown;
  try {
    page = (
      JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
        page?: unknown;
      }
    ).page;
  } catch {
    page = undefined;
  }
  if (
    typeof page === "number" &&
    Number.isSafeInteger(page) &&
    page > 1 &&
    resourceCursorFor(page) === cursor
  ) {
    return page;
  }
  throw new BadUserInputError(
    "`params.cursor` is not a cursor this server issued",
    "params.cursor",
  );
}

/**
 * One page of the concrete `resources/list` enumeration (w2/m27:t004).
 *
 * A pinned credential enumerates its one ledger, on one page; an unpinned
 * credential enumerates one catalog page of {@link LEDGERS_PER_RESOURCE_PAGE}
 * ledgers, with a `nextCursor` while the catalog page comes back full
 * (w31-routine/472). Static segments come from the descriptors'
 * `listSegment`; file URIs come from the ledger's source files, capped.
 * Listing authorizes exactly like reading (each service call runs its own
 * `authorizeLedger`) but grants nothing: a listed URI still passes the
 * per-read gate, so a grant revoked after listing bites on the next fetch
 * (ADR 0007 D5).
 */
export async function listLedgerResources(
  context: McpRequestContext,
  page = 1,
): Promise<ListedMcpResourcePage> {
  const { ledgerScope } = context.identity;
  const ledgers = ledgerScope
    ? page === 1
      ? [ledgerScope]
      : []
    : (
        await context.ledgerWorkflow.listLedgers({
          identity: context.identity,
          args: { page, limit: LEDGERS_PER_RESOURCE_PAGE },
        })
      ).map((ledger) => ledger.fullName);
  // The has-more rule every numbered catalog read uses: a full page may be
  // followed by another. A pinned credential's catalog is its one ledger.
  const { nextPage } = ledgerScope
    ? { nextPage: undefined }
    : numberedPage({
        returned: ledgers.length,
        page,
        limit: LEDGERS_PER_RESOURCE_PAGE,
      });
  const listed: ListedMcpResource[] = [];
  const fileTemplate = MCP_RESOURCES.find(
    (descriptor) => descriptor.listPerSourceFile,
  );
  for (const requested of ledgers) {
    // The pin ceiling applies to listing exactly as to reading: a pinned
    // credential cannot widen itself by enumerating.
    const ledgerId = resolveMcpLedger(context, requested);
    for (const descriptor of MCP_RESOURCES) {
      if (descriptor.listSegment === undefined) continue;
      listed.push({
        template: descriptor.name,
        uri: `${RESOURCE_SCHEME}://${ledgerId}/${descriptor.listSegment}`,
        title: descriptor.title,
        mimeType: descriptor.mimeType,
      });
    }
    if (fileTemplate) {
      // A ledger whose files cannot be read contributes its static entries
      // but no file URIs — a revoked grant between catalog and files must not
      // fail the whole list.
      const files = await context.services.ledgerData
        .getSourceFiles({ ledgerId, identity: context.identity })
        .catch((): string[] => []);
      for (const path of files.slice(0, MAX_LISTED_SOURCE_FILES)) {
        // Percent-encode each segment so filenames with `#`, `?`, `%`, spaces,
        // or non-ASCII round-trip through `QueryResourceTemplate.match` while
        // preserving `/` directory separators (w31-routine/069).
        const encodedPath = path.split("/").map(encodeURIComponent).join("/");
        listed.push({
          template: fileTemplate.name,
          uri: `${RESOURCE_SCHEME}://${ledgerId}/files/${encodedPath}`,
          title: fileTemplate.title,
          mimeType: fileTemplate.mimeType,
        });
      }
    }
  }
  return {
    resources: listed,
    ...(nextPage !== undefined && { nextCursor: resourceCursorFor(nextPage) }),
  };
}

/** The SDK template object for a descriptor.
 *
 * Memoized per descriptor: the MCP endpoint is stateless and rebuilds its
 * registry per request, but a template is fully determined by the static
 * descriptor — only the read handler needs per-request state. Without the
 * cache every request re-parses ~70 RFC 6570 templates twice each. */
const templateCache = new WeakMap<
  McpResourceDescriptor,
  QueryResourceTemplate
>();
export const queryTemplateFor = (
  descriptor: McpResourceDescriptor,
): QueryResourceTemplate => {
  const cached = templateCache.get(descriptor);
  if (cached) return cached;
  const template = queryTemplate(
    descriptor.uriTemplate,
    descriptor.queryNames ?? [],
    descriptor.uriAliases,
  );
  templateCache.set(descriptor, template);
  return template;
};
/**
 * The SDK template object for a descriptor. It carries no list callback:
 * `resources/list` is answered by the composition root, which pages it
 * (w31-routine/472). The wrapper is rebuilt per call while the parsed URI
 * template stays cached.
 */
export const resourceTemplateFor = (
  descriptor: McpResourceDescriptor,
): ResourceTemplate => {
  return new ResourceTemplate(queryTemplateFor(descriptor), {
    list: undefined,
  });
};
