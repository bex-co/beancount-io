/**
 * The feed's domain types, owned by the service so GraphQL, REST and MCP
 * all read one shape without importing the GraphQL DTO classes. The
 * GraphQL adapter registers {@link FeedSource} as its enum and maps these
 * fields onto its classes (structural compatibility makes the mapping
 * implicit at the resolver).
 */
export enum FeedSource {
  BLOG = "BLOG",
  LEDGER_RSS = "LEDGER_RSS",
  /** Product releases from the localized changelog RSS feed. */
  CHANGELOG = "CHANGELOG",
}

export interface FeedItem {
  id: string;
  title: string;
  summary?: string;
  link: string;
  publishedAt: Date;
  author?: string;
  authorAvatar?: string;
  source: FeedSource;
}

export interface FeedResponse {
  items: FeedItem[];
  total: number;
  hasMore: boolean;
}

/** Pagination and filters for one feed read, as every surface supplies them. */
export interface GetFeedArgs {
  offset?: number;
  limit?: number;
  source?: string;
  locale?: string;
}
