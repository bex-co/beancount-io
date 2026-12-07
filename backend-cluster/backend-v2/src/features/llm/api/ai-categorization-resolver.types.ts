import { Field, InputType, ObjectType, Float, Int } from "type-graphql";

@InputType()
export class TransactionToCategorizeInput {
  @Field(() => Int)
  rowIndex: number;

  @Field(() => String)
  date: string;

  @Field(() => String)
  payee: string;

  @Field(() => String)
  description: string;

  @Field(() => Float)
  amount: number;
}

@ObjectType()
export class CategorySuggestion {
  @Field(() => Int, {
    description:
      "The row's position: in the transactions sent, or for a Bank Sync suggestion in the staged rows the server read, newest first.",
  })
  rowIndex: number;

  @Field(() => String, {
    nullable: true,
    description:
      "For a Bank Sync suggestion, the staged row's Plaid `transactionId`, the id the import takes; pair suggestions with rows by it, since the staging queue can change between reads. Null for a Smart Import suggestion, whose rows the caller sent.",
  })
  transactionId?: string | null;

  @Field(() => String)
  targetAccount: string;

  @Field(() => Float)
  confidence: number;

  @Field(() => String)
  source: string;

  @Field(() => String, { nullable: true })
  reasoning?: string;
}
