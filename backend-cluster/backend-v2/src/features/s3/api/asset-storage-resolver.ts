import { Resolver, Mutation, Query, Arg, Ctx } from "type-graphql";
import { Authenticated } from "@/server/graphql/authenticated";
import { IContext } from "@/server/graphql/context";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import { resolveObjectKey } from "@/features/ledger/utils/object-key-alias";
import { TEMP_ASSET_SIZE_DESCRIPTION } from "@/features/s3/temp-asset-size-description";
import { ASSET_VIEW_DESCRIPTION } from "@/features/s3/asset-view-description";
import {
  TempAssetUploadUrlResponse,
  TempAssetDownloadUrlResponse,
} from "./asset-storage-resolver.types";

@Resolver()
export class AssetStorageResolver {
  constructor(private readonly assetStorage: IAssetStorageService) {}

  @Authenticated()
  @Mutation(() => TempAssetUploadUrlResponse, {
    description: `Presign a PUT for a temporary upload the current user owns; expiresIn is seconds. A given mimeType is signed: PUT with the uploadHeaders returned (Content-Type: <mimeType>). ${TEMP_ASSET_SIZE_DESCRIPTION}`,
  })
  async generateTempAssetUploadUrl(
    @Arg("mimeType", () => String, { nullable: true })
    mimeType: string | undefined,
    @Arg("filename", () => String, { nullable: true })
    filename: string | undefined,
    @Ctx() ctx: IContext,
  ): Promise<TempAssetUploadUrlResponse> {
    // The uploader is bound into the object key; the session supplies it, so a
    // key can never be minted under another user's scope.
    return this.assetStorage.generateUploadUrl(ctx.getCurrentIdentity(), {
      filename: filename ?? undefined,
      mimeType: mimeType ?? undefined,
    });
  }

  @Authenticated()
  @Query(() => TempAssetDownloadUrlResponse, {
    description: `Generate a presigned download URL for a temporary asset uploaded by the current user. Foreign, malformed, and permanent keys are not exposed. ${ASSET_VIEW_DESCRIPTION}`,
  })
  async generateTempAssetDownloadUrl(
    @Arg("objectKey", () => String, {
      nullable: true,
      description: "S3 object key returned by generateTempAssetUploadUrl",
    })
    objectKey: string | undefined,
    @Arg("s3ObjectKey", () => String, {
      nullable: true,
      description: "Alias of objectKey, as the parse routes spell it.",
    })
    s3ObjectKey: string | undefined,
    @Arg("receiptObjectKey", () => String, {
      nullable: true,
      description: "Alias of objectKey, as the insert path spells it.",
    })
    receiptObjectKey: string | undefined,
    @Ctx() ctx: IContext,
  ): Promise<TempAssetDownloadUrlResponse> {
    // Ownership is enforced in the service: only tmp/ keys uploaded by the
    // caller can be presigned, never another tenant's or a permanent asset.
    return this.assetStorage.generateTempDownloadUrl(
      ctx.getCurrentIdentity(),
      resolveObjectKey({ objectKey, s3ObjectKey, receiptObjectKey }),
    );
  }
}
