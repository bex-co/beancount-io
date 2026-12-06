import {
  Args,
  ArgsType,
  Ctx,
  Field,
  Int,
  ObjectType,
  Query,
  Resolver,
} from "type-graphql";
import { AllowAnonymous } from "@/server/graphql/authenticated";
import { IContext } from "@/server/graphql/context";
import { GraphQLJSON } from "graphql-scalars";
import type {
  ILedgerShellService,
  ShellQueryResult,
} from "@/features/ledger/service/ledger-shell-service";
import { BQL_SIZE_DESCRIPTION } from "@/features/ledger/utils/bql-size-description";
import { BQL_TODAY_DESCRIPTION } from "@/features/ledger/utils/relative-time-description";

// Type for row cells - can be string, number, boolean, null or object
type RowCell = string | number | boolean | null | Record<string, unknown>;

/**
 * GraphQL keeps the empty string for a NULL cell (w23-routine/075 b1): the generated
 * dashboard and mobile clients were built against it, while REST and MCP
 * structured results carry a real `null`.
 */
function withBlankNullCells(result: ShellQueryResult): ShellQueryResult {
  if (!result.table) return result;
  return {
    ...result,
    table: {
      ...result.table,
      rows: result.table.rows.map((row) => row.map((cell) => cell ?? "")),
    },
  };
}

@ObjectType()
class QueryColumn {
  @Field(() => String)
  name: string;

  @Field(() => String)
  dtype: string;
}

@ObjectType()
class QueryResultTable {
  @Field(() => [QueryColumn])
  types: QueryColumn[];

  @Field(() => [[GraphQLJSON]], {
    description: "Query result rows as array of arrays",
  })
  rows: RowCell[][];

  @Field(() => String, { nullable: true })
  t?: string;
}

@ObjectType()
class QueryResultText {
  @Field(() => String)
  contents: string;

  @Field(() => String, { nullable: true })
  t?: string;
}

@ObjectType()
class QueryShellTextResult {
  @Field(() => String)
  text: string;

  // The whole result's row count beside the text (w23-routine/168): without it a
  // zero-row result is a bare `""`, indistinguishable from nothing. MCP
  // leads its text block with the same count; the service already
  // returned it here, but the schema dropped it.
  @Field(() => Int, { nullable: true })
  rowCount?: number | null;
}

@ObjectType()
class QueryResult {
  @Field(() => QueryResultTable, { nullable: true })
  table?: QueryResultTable;

  @Field(() => QueryResultText, { nullable: true })
  text?: QueryResultText;

  @Field(() => String, { description: "Result type: 'table' or 'text'" })
  resultType: string;
}

@ArgsType()
class ShellQueryArgs {
  @Field(() => String)
  ledgerId: string;

  @Field(() => String)
  query: string;
}

@Resolver()
export class LedgerShellQueryResolver {
  constructor(private readonly shellService: ILedgerShellService) {}

  @AllowAnonymous()
  @Query(() => QueryResult, {
    description: `Execute a shell query on a ledger. ${BQL_SIZE_DESCRIPTION} ${BQL_TODAY_DESCRIPTION}`,
    nullable: true,
  })
  public async queryShell(
    @Args() args: ShellQueryArgs,
    @Ctx() ctx: IContext,
  ): Promise<QueryResult | null> {
    const result = await this.shellService.queryShell({
      ledgerId: args.ledgerId,
      identity: ctx.identity,
      query: args.query,
    });
    return withBlankNullCells(result);
  }

  @AllowAnonymous()
  @Query(() => QueryShellTextResult, {
    description:
      "Execute a shell query on a ledger and return plain text output. " +
      BQL_SIZE_DESCRIPTION +
      " " +
      BQL_TODAY_DESCRIPTION,
    nullable: true,
  })
  public async queryShellText(
    @Args() args: ShellQueryArgs,
    @Ctx() ctx: IContext,
  ): Promise<QueryShellTextResult | null> {
    return this.shellService.queryShellText({
      ledgerId: args.ledgerId,
      identity: ctx.identity,
      query: args.query,
    });
  }
}
