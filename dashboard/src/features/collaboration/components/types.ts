import type { SearchUser } from "@/graphql/definitions";
import type { CollaboratorPermissionType } from "@/common/lib/beancount/collaborator-access";

export type { CollaboratorPermissionType };

export interface InviteFailure {
  username: string;
  reason: string;
}

export type HandleInviteFunc = (
  users: SearchUser[],
  permission: CollaboratorPermissionType,
) => Promise<InviteFailure[]>;
