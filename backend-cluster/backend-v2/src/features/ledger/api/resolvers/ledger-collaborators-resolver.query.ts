import {
  Arg,
  Args,
  ArgsType,
  Ctx,
  Field,
  ObjectType,
  Query,
  Resolver,
} from "type-graphql";
import { Authenticated } from "@/server/graphql/authenticated";
import { IContext } from "@/server/graphql/context";
import type { ILedgerCollaboratorsWorkflow } from "@/features/ledger/workflow/ledger-collaborators-workflow";
import { WITHHELD_GRAPHQL_DESCRIPTION } from "@/features/ledger/utils/collaborator-field-descriptions";

const withheld = { nullable: true, description: WITHHELD_GRAPHQL_DESCRIPTION };

@ObjectType()
class User {
  @Field(() => Number, { nullable: true })
  id?: number;

  @Field(() => String, { nullable: true })
  login?: string;

  @Field(() => String, { nullable: true })
  fullName?: string;

  @Field(() => String, withheld)
  email?: string;

  @Field(() => Boolean, withheld)
  active?: boolean;

  @Field(() => Boolean, withheld)
  isAdmin?: boolean;

  @Field(() => String, { nullable: true })
  created?: string;

  @Field(() => String, withheld)
  lastLogin?: string;
}

@ObjectType()
class LedgerCollaborator {
  @Field(() => String, { nullable: true })
  permission?: string;

  @Field(() => String, { nullable: true })
  roleName?: string;

  @Field(() => User, { nullable: true })
  user?: User;
}

@ArgsType()
class PaginationArgs {
  @Field(() => Number, { nullable: true })
  page?: number;

  @Field(() => Number, { nullable: true })
  limit?: number;
}

@ArgsType()
class GetCollaboratorPermissionArgs {
  @Field(() => String)
  ledgerId: string;

  @Field(() => String)
  collaborator: string;
}

@ObjectType()
class CollaboratorUser extends User {
  @Field(() => String, { nullable: true })
  permission?: "read" | "write" | "admin";
}

@Resolver(() => CollaboratorUser)
export class LedgerCollaboratorsQueryResolver {
  constructor(
    private readonly collaboratorsWorkflow: ILedgerCollaboratorsWorkflow,
  ) {}

  @Query(() => [CollaboratorUser])
  @Authenticated()
  async listLedgerCollaborators(
    @Arg("ledgerId") ledgerId: string,
    @Args() { page, limit }: PaginationArgs,
    @Ctx() ctx: IContext,
  ): Promise<CollaboratorUser[]> {
    return this.collaboratorsWorkflow.listCollaborators({
      identity: ctx.getCurrentIdentity(),
      ledgerId,
      page,
      limit,
    });
  }

  @Query(() => LedgerCollaborator)
  @Authenticated()
  async getLedgerCollaboratorPermission(
    @Args() { ledgerId, collaborator }: GetCollaboratorPermissionArgs,
    @Ctx() ctx: IContext,
  ): Promise<LedgerCollaborator> {
    return this.collaboratorsWorkflow.getCollaboratorPermission({
      identity: ctx.getCurrentIdentity(),
      ledgerId,
      collaborator,
    });
  }
}
