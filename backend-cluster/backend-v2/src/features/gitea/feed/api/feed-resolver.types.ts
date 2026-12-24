import { ArgsType, Field, ObjectType, registerEnumType } from "type-graphql";
import { FeedSource } from "../service/feed-types";

export { FeedSource };

registerEnumType(FeedSource, {
  name: "FeedSource",
  description: "Source type of the feed item",
});

@ObjectType()
export class FeedItem {
  @Field(() => String)
  id: string;

  @Field(() => String)
  title: string;

  @Field(() => String, { nullable: true })
  summary?: string;

  @Field(() => String)
  link: string;

  @Field(() => Date)
  publishedAt: Date;

  @Field(() => String, { nullable: true })
  author?: string;

  @Field(() => String, { nullable: true })
  authorAvatar?: string;

  @Field(() => FeedSource)
  source: FeedSource;
}

@ObjectType()
export class FeedResponse {
  @Field(() => [FeedItem])
  items: FeedItem[];

  @Field(() => Number)
  total: number;

  @Field(() => Boolean)
  hasMore: boolean;
}

@ArgsType()
export class GetFeedArgs {
  @Field(() => Number, {
    defaultValue: 0,
    description: "Items to skip: a non-negative integer.",
  })
  offset: number;

  @Field(() => Number, {
    defaultValue: 10,
    description: "Items per page: an integer from 1 to 100.",
  })
  limit: number;

  @Field(() => String, {
    nullable: true,
    description:
      "Restrict the feed to one source: BLOG, LEDGER_RSS, or CHANGELOG. Omit for the merged feed.",
  })
  source?: string;

  @Field(() => String, {
    nullable: true,
    description:
      "Language code (en, zh, etc.). If not provided, uses user's profile locale.",
  })
  locale?: string;
}
