import {
  Arg,
  Ctx,
  Field,
  InputType,
  Mutation,
  ObjectType,
  Query,
  Resolver,
  registerEnumType,
} from "type-graphql";
import type { IContext } from "@/server/graphql/context";
import { Authenticated } from "@/server/graphql/authenticated";
import {
  type IStoreBillingService,
  StoreProvider,
} from "../service/store-billing-service";

registerEnumType(StoreProvider, {
  name: "StoreProvider",
  description: "The store a purchase was made in.",
});

@ObjectType("StoreBillingIdentity", {
  description:
    "What the app attaches to a store purchase so the purchase names this account.",
})
class StoreBillingIdentity {
  @Field({ description: "Apple's appAccountToken." })
  appleAppAccountToken!: string;

  @Field({ description: "Google Play's obfuscated account ID." })
  googleObfuscatedAccountId!: string;
}

@InputType("ConfirmStorePurchaseInput")
class ConfirmStorePurchaseInput {
  @Field(() => StoreProvider)
  provider!: StoreProvider;

  @Field(() => String, {
    nullable: true,
    description:
      "For the App Store: the transaction's jwsRepresentation from StoreKit 2.",
  })
  signedTransaction?: string | null;

  @Field(() => String, {
    nullable: true,
    description:
      "For Google Play: the purchase's purchaseToken from Play Billing.",
  })
  purchaseToken?: string | null;
}

@ObjectType("StorePurchase", {
  description:
    "A store purchase the server verified with the store and recorded for this account.",
})
class StorePurchase {
  @Field(() => StoreProvider)
  provider!: StoreProvider;

  @Field({
    description:
      "PRODUCTION, or SANDBOX for App Review, TestFlight and test purchases.",
  })
  environment!: string;

  @Field()
  productId!: string;

  @Field(() => String, { nullable: true })
  tier!: string | null;

  @Field(() => String, { nullable: true })
  interval!: string | null;

  @Field({
    description:
      "ACTIVE, GRACE, PENDING, ON_HOLD, EXPIRED, REVOKED or UNKNOWN.",
  })
  status!: string;

  @Field(() => Date, {
    nullable: true,
    description: "When the paid or grace period ends.",
  })
  accessEndsAt!: Date | null;

  @Field()
  willRenew!: boolean;

  @Field({
    description: "Whether the purchase gives this account its plan now.",
  })
  grantsPlan!: boolean;
}

/** GraphQL is an adapter; all billing policy and work live in the service. */
@Resolver()
export class StoreBillingResolver {
  constructor(private readonly storeBilling: IStoreBillingService) {}

  @Authenticated()
  @Query(() => StoreBillingIdentity, {
    description:
      "Returns your store billing identifiers, creating them on first read. Requires a full signed-in session or the Beancount app.",
  })
  async storeBillingIdentity(
    @Ctx() context: IContext,
  ): Promise<StoreBillingIdentity> {
    return this.storeBilling.storeBillingIdentity(context.getCurrentIdentity());
  }

  @Authenticated()
  @Mutation(() => StorePurchase, {
    description:
      "Verifies a store purchase with the store and records it for your account, which then has its plan. Also restores purchases and claims one made before sign-in. A purchase that belongs to another account is refused with a CONFLICT naming that account's masked email. Requires a full signed-in session or the Beancount app.",
  })
  async confirmStorePurchase(
    @Ctx() context: IContext,
    @Arg("input", () => ConfirmStorePurchaseInput)
    input: ConfirmStorePurchaseInput,
  ): Promise<StorePurchase> {
    return this.storeBilling.confirmStorePurchase(
      context.getCurrentIdentity(),
      input,
    );
  }
}
