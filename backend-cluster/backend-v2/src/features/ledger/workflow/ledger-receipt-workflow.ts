import { posix } from "node:path";
import {
  type EntryWriteRun,
  runIdempotentEntryWrite,
  unconfirmedWhileOpen,
} from "@/features/ledger/utils/entry-write-idempotency";
import { retryLostEntryWriteRace } from "@/features/ledger/utils/entry-write-race";
import {
  resolveEntryFile,
  resolveReceiptFolder,
} from "@/features/ledger/utils/entry-file-resolver";
import { parseDirectiveDate } from "@/features/ledger/utils/directive-date";
import { assertValidReceiptInsertInput } from "@/features/ledger/utils/receipt-insert-validation";
import {
  assertTempAssetKey,
  promotedAssetFilename,
  tempAssetKeyExtension,
} from "@/features/s3/temp-asset-key";
import {
  assertTempAssetSize,
  tempAssetTooLargeError,
} from "@/features/s3/temp-asset-size";
import { receiptExtensionOf } from "@/shared/media-type";
import { parseLedgerId } from "@/shared/str";
import { nanoidBase58, seededBase58 } from "@/shared/nanoid-base58";
import { fetchAssetAsBase64 } from "@/shared/fetch-asset-base64";
import {
  type BcioOptionsPublic,
  rethrowFavaError,
  unwrapFavaResponse,
} from "@/foundation/fava";
import { NotFoundError, withoutAllowInvalidOffer } from "@/shared/errors";
import { summarizeHttpError } from "@/shared/http-error-summary";
import { logger } from "@/shared/logger";
import type { IFavaClientFactory } from "@/foundation/clients/fava-client-factory";
import type { IAssetStorageService } from "@/features/s3/service/asset-storage-service";
import type {
  ILedgerEntryWriter,
  LedgerEntryInput,
} from "@/features/ledger/service/ledger-entry-service";
import type { ReportedProjection } from "@/features/ledger/utils/bean-check-errors";
import type { AppConfig } from "@/config/config";
import type { Identity } from "@/server/api/identity";
import {
  AUTHORIZATION_ACTIONS,
  ledgerResource,
  TEMP_ASSET_NOT_FOUND_HINT,
  tempAssetResource,
  type IAuthorizationService,
} from "@/server/api/authorization";

const moduleLogger = logger.child({ module: "ledger-receipt-workflow" });

const LINK_ID_LENGTH = 8;

type ReceiptPostingInput = {
  account: string;
  amountNumber: string;
  amountCurrency: string;
};

export type InsertReceiptInput = {
  date: string;
  payee: string;
  description: string;
  postings: ReceiptPostingInput[];
  documentAccount: string;
};

export type InsertReceiptResult = {
  success: boolean;
  /**
   * Files the commit wrote, for MCP's `wrote` (the bulk route reports files,
   * not lines): the entry files, then under git storage the receipt
   * (w31-routine/430). Absent when unresolvable (w23-routine/083).
   */
  files?: string[];
  /**
   * The hash each committed entry now carries, in request order — under
   * git storage the document directive first, then the transaction.
   * Absent when unresolvable (w23-routine/083).
   */
  entryHashes?: string[];
  /**
   * The sha of the commit that wrote the entries (w23-routine/m42) and, under
   * git storage, the receipt, so reverting it undoes the whole insert
   * (w31-routine/430).
   */
  commit?: string;
  /**
   * The ledger's projection check for the committed entries, stored in the
   * requestId idempotency record so an MCP replay returns Attempt 1's verdict
   * without re-reading getErrors (w31-routine/500).
   */
  validation?: ReportedProjection;
};

export interface ILedgerReceiptWorkflow {
  /**
   * Takes the caller's real `Identity`, not a bare userId, because the
   * composite receipt decision must include credential scopes and ledger pin
   * before either storage strategy starts.
   */
  insertReceiptTransaction(params: {
    ledgerId: string;
    receiptObjectKey: string;
    input: InsertReceiptInput;
    identity: Identity;
    /** Retry key: the same id and request return the first result (w3-routine/m61). */
    requestId?: string | null;
  }): Promise<InsertReceiptResult>;
}

function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

/** The receipt's repository path in `folder`, where `""` is the ledger root. */
function buildReceiptPath(
  date: string,
  payee: string,
  ext: string,
  id: string,
  folder: string,
): string {
  const slug = slugify(payee) || "receipt";
  const name = `${date}-${slug}-${id}${ext}`;
  return folder ? `${folder}/${name}` : name;
}

/**
 * `repoPath` as a `document` directive in `declaringFile` must spell it:
 * Beancount resolves a relative document path against the directory of the
 * file that declares it, not the repository root, so a receipt routed to
 * `books/docs.bean` names `../documents/…` (w31-routine/019). Both paths are rooted
 * at `/` first so the result never depends on the process's working
 * directory.
 */
function documentPathFrom(declaringFile: string, repoPath: string): string {
  return posix.relative(posix.dirname(`/${declaringFile}`), `/${repoPath}`);
}

/** The receipt's transaction, linked or annotated the way its storage needs. */
function receiptTransaction(
  input: InsertReceiptInput,
  extra: { links: string[] } | { meta: Record<string, string> },
): LedgerEntryInput {
  return {
    type: "transaction",
    entry: {
      date: input.date,
      flag: "*",
      payee: input.payee,
      narration: input.description,
      postings: input.postings.map((p) => ({
        account: p.account,
        units: { number: p.amountNumber, currency: p.amountCurrency },
      })),
      ...extra,
    },
  };
}

/**
 * The extension a receipt is stored under in git: its upload key's,
 * lowercased, as the upload URL allowed it; else the one the type it was
 * stored with names; else none. Six image and PDF extensions were all it
 * kept, so an iPhone's `.heic` or a saved `.eml` was stored with no type, while
 * S3 storage keeps the key's filename, extension included (w31-routine/431).
 */
function receiptExtension(
  objectKey: string,
  contentType: string | undefined,
): string {
  return tempAssetKeyExtension(objectKey) || receiptExtensionOf(contentType);
}

export class LedgerReceiptWorkflow implements ILedgerReceiptWorkflow {
  constructor(
    private readonly favaClientFactory: IFavaClientFactory,
    private readonly assetStorage: IAssetStorageService,
    private readonly ledgerEntryWriter: ILedgerEntryWriter,
    private readonly config: Pick<AppConfig, "dashboard" | "tempAssetMaxBytes">,
    private readonly authorization: IAuthorizationService,
  ) {}

  async insertReceiptTransaction(params: {
    ledgerId: string;
    receiptObjectKey: string;
    input: InsertReceiptInput;
    identity: Identity;
    /** Retry key: the same id and request return the first result (w3-routine/m61). */
    requestId?: string | null;
  }): Promise<InsertReceiptResult> {
    const { ledgerId, receiptObjectKey, input, identity } = params;
    // One composite decision precedes the options read, S3 promotion, file
    // commit, and ledger mutation. LedgerEntry's later authorization is
    // intentional defense in depth at the final write boundary.
    assertTempAssetKey(receiptObjectKey, "receiptObjectKey");
    assertValidReceiptInsertInput(input);
    await this.authorization.authorizeOrThrow({
      principal: identity,
      action: AUTHORIZATION_ACTIONS.ASSISTED_RECEIPT_INSERT,
      resource: [tempAssetResource(receiptObjectKey), ledgerResource(ledgerId)],
    });
    // The receipt's file name and link carry this id, so a repeat has to make
    // the same one: another would be another commit (w23-routine/548).
    const linkId = params.requestId
      ? seededBase58(
          JSON.stringify([
            identity.userId,
            ledgerId,
            params.requestId,
            receiptObjectKey,
          ]),
          LINK_ID_LENGTH,
        )
      : nanoidBase58(LINK_ID_LENGTH);
    // After authorization, so a stored result is only ever replayed to a
    // caller allowed to make the write; before the receipt is promoted, so a
    // retry neither stores a second copy nor posts a second entry.
    return runIdempotentEntryWrite({
      userId: identity.userId,
      ledgerId,
      operation: "insertReceipt",
      committed: (result) => result.success,
      requestId: params.requestId,
      request: { receiptObjectKey, input },
      // A commit another write overtook stored nothing, so the whole insert
      // runs again on what landed, check included, as the entry writes do
      // (w31-routine/007): two inserts at once both commit (w31-routine/433).
      // Inside the id's claim: a retry is the same write, not a second one.
      write: (run?: EntryWriteRun<string>) =>
        unconfirmedWhileOpen(run, () =>
          retryLostEntryWriteRace(
            ledgerId,
            () =>
              this.insertAuthorized({
                ledgerId,
                receiptObjectKey,
                input,
                identity,
                linkId,
                run,
              }),
            { firstAtOnce: true },
          ),
        ),
    }).catch((error: unknown) => {
      // The insert takes no allowInvalid, so its refusals must not offer one.
      throw withoutAllowInvalidOffer(error);
    });
  }

  private async insertAuthorized(params: {
    ledgerId: string;
    receiptObjectKey: string;
    input: InsertReceiptInput;
    identity: Identity;
    linkId: string;
    run?: EntryWriteRun<string>;
  }): Promise<InsertReceiptResult> {
    const { ledgerId, receiptObjectKey, input, identity, linkId, run } = params;
    const { userId } = identity;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      userId,
    );

    const bcioResponse = await favaApiClient.reports
      .getLedgerBcioOptions(ledgerOwner, ledgerName)
      .catch(rethrowFavaError("get the ledger's Beancount.io options"));
    const bcioData = bcioResponse.data.success
      ? bcioResponse.data.data
      : undefined;

    if (bcioData?.receipt_storage === "git") {
      return this.gitStrategy({
        ledgerId,
        receiptObjectKey,
        input,
        identity,
        bcioData,
        linkId,
        run,
      });
    }
    return this.s3Strategy({
      ledgerId,
      receiptObjectKey,
      input,
      identity,
      run,
    });
  }

  private async gitStrategy(params: {
    ledgerId: string;
    receiptObjectKey: string;
    input: InsertReceiptInput;
    identity: Identity;
    bcioData: BcioOptionsPublic;
    linkId: string;
    run?: EntryWriteRun<string>;
  }): Promise<InsertReceiptResult> {
    const { ledgerId, receiptObjectKey, input, identity, bcioData, run } =
      params;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    // A folder the ledger can't store the receipt in is refused before
    // anything is checked or stored (w31-routine/153).
    const receiptFolder = resolveReceiptFolder(bcioData);

    const linkTag = `rcpt_${params.linkId}`;
    const transaction = receiptTransaction(input, { links: [linkTag] });
    // Checked before the receipt is downloaded, so a refused entry —
    // unbalanced, an unknown account — is refused as under S3 storage, ahead
    // of a missing upload (w23-routine/058, w31-routine/092). The document
    // directive is checked with the commit that stores its file.
    await this.checkEntry(ledgerId, identity, transaction, run);

    // The directive lands where the bulk write routes a document; its path
    // must resolve from there. The date passed the check above.
    const documentFile = resolveEntryFile(
      "Document",
      parseDirectiveDate(input.date),
      bcioData,
    );

    // The receipt is read whole and base64-encoded into the commit, so one
    // over the cap is refused before the download; the download is capped
    // too, since the upload URL can replace the object after this check.
    // Issued but never uploaded is the same miss the S3 store reports (w1/190).
    const maxBytes = this.config.tempAssetMaxBytes;
    await this.assertUploadWithinCap(receiptObjectKey);
    const { downloadUrl } =
      await this.assetStorage.generateDownloadUrl(receiptObjectKey);
    const receipt = await fetchAssetAsBase64(downloadUrl, {
      maxBytes,
      missing: () =>
        new NotFoundError(
          "Temporary asset",
          undefined,
          TEMP_ASSET_NOT_FOUND_HINT,
        ),
      tooLarge: () => tempAssetTooLargeError("receiptObjectKey", maxBytes),
    });
    const receiptPath = buildReceiptPath(
      input.date,
      input.payee,
      receiptExtension(receiptObjectKey, receipt.contentType),
      params.linkId,
      receiptFolder,
    );

    // The receipt rides in the entries' commit. Stored in a commit of its
    // own, it outlived an undo of the commit this answers, with nothing
    // naming it (w31-routine/430); now that one commit is the whole insert,
    // and a refusal — the document directive, a lost race — stores nothing.
    // Receipts don't get mobile directive-limit bypass treatment yet — no
    // caller of this workflow threads a platform through today.
    const committed = await this.ledgerEntryWriter.writeBulkEntries(
      identity.userId,
      ledgerOwner,
      ledgerName,
      [
        {
          type: "document",
          entry: {
            date: input.date,
            account: input.documentAccount,
            filename: documentPathFrom(documentFile, receiptPath),
            links: [linkTag],
          },
        },
        transaction,
      ],
      "web",
      false,
      false,
      { attachments: [{ path: receiptPath, content: receipt.base64 }], run },
    );

    // Consumed like S3 storage's: left in place, the same key stored a second
    // copy and booked the transaction again (w31-routine/432).
    await this.deleteConsumedUpload(receiptObjectKey);

    return {
      success: true,
      ...(committed.files !== undefined && { files: committed.files }),
      ...(committed.entryHashes !== undefined && {
        entryHashes: committed.entryHashes,
      }),
      ...(committed.commit && { commit: committed.commit }),
      ...(committed.validation !== undefined && {
        validation: committed.validation,
      }),
    };
  }

  /**
   * Refuse the entry before anything is stored for it. Not on a repeat of an
   * insert nobody answered: that one may be in the ledger, which could refuse
   * a second copy, and its commit runs the same checks.
   */
  private async checkEntry(
    ledgerId: string,
    identity: Identity,
    transaction: LedgerEntryInput,
    run: EntryWriteRun<string> | undefined,
  ): Promise<void> {
    if (run?.unanswered.length) return;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    await this.ledgerEntryWriter.writeBulkEntries(
      identity.userId,
      ledgerOwner,
      ledgerName,
      [transaction],
      "web",
      false,
      true,
      { refuseOnError: true },
    );
  }

  /**
   * Refuse an upload that never arrived, or one over the size cap. Answers
   * the ETag of the object it checked, so a promotion copies that one only.
   */
  private async assertUploadWithinCap(
    receiptObjectKey: string,
  ): Promise<{ etag?: string }> {
    const { contentLength, etag } =
      await this.assetStorage.getObjectMetadata(receiptObjectKey);
    assertTempAssetSize(
      contentLength,
      this.config.tempAssetMaxBytes,
      "receiptObjectKey",
    );
    return { etag };
  }

  /**
   * Delete the temporary upload once the entries naming its receipt have
   * committed, so its key answers NOT_FOUND from then on. Never earlier: a
   * refused write keeps it for a retry. A failed delete only warns, since the
   * insert itself has committed.
   */
  private async deleteConsumedUpload(receiptObjectKey: string): Promise<void> {
    await this.assetStorage.deleteTempAsset(receiptObjectKey).catch((error) => {
      moduleLogger.warn("Failed to delete temp receipt asset after promotion", {
        receiptObjectKey,
        error: summarizeHttpError(error),
      });
    });
  }

  /**
   * Promote the S3 upload once the entry naming it has committed, then
   * consume it. Promoted first, a commit refused or overtaken by a concurrent
   * write left a permanent copy that no entry named (w31-routine/433). A
   * failed copy only logs: the entry has committed, so the insert answers it,
   * since failing would free its requestId for a resend that posts it twice.
   * The upload is kept, so the receipt can still be promoted. Only the object
   * the size check saw is promoted: one the upload URL replaced while the
   * entry committed is refused, so nothing over the cap lands in `assets/`.
   */
  private async promoteCommittedReceipt(
    receiptObjectKey: string,
    scope: string,
    checkedEtag: string | undefined,
  ): Promise<void> {
    try {
      await this.assetStorage.copyTempToPermanent({
        objectKey: receiptObjectKey,
        scope,
        checked: {
          etag: checkedEtag,
          maxBytes: this.config.tempAssetMaxBytes,
        },
      });
    } catch (error) {
      moduleLogger.error(
        "Receipt entry committed but its upload was not promoted",
        {
          receiptObjectKey,
          scope,
          error: summarizeHttpError(error),
        },
      );
      return;
    }
    await this.deleteConsumedUpload(receiptObjectKey);
  }

  private async s3Strategy(params: {
    ledgerId: string;
    receiptObjectKey: string;
    input: InsertReceiptInput;
    identity: Identity;
    run?: EntryWriteRun<string>;
  }): Promise<InsertReceiptResult> {
    const { ledgerId, receiptObjectKey, input, identity, run } = params;
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);

    // Checked before anything else, so a refused entry is refused ahead of a
    // missing upload and leaves no permanent copy behind (w23-routine/058,
    // w31-routine/092); the receipt URL does not change what is checked.
    await this.checkEntry(
      ledgerId,
      identity,
      receiptTransaction(input, { meta: { receipt: "" } }),
      run,
    );

    const adminClient = this.favaClientFactory.getAdminClient();
    const ledger = await unwrapFavaResponse(
      adminClient.ledgers.getLedger(ledgerOwner, ledgerName),
      "fetch ledger metadata",
    );
    const repoId = ledger.id;

    // Issued but never uploaded, or already consumed: refused before the
    // entry is written, as the copy below would refuse it (w1/190). So is one
    // over the cap, as under git storage; the copy is of the object checked.
    const { etag } = await this.assertUploadWithinCap(receiptObjectKey);
    // The permanent name comes from the upload key, so the entry can name
    // the receipt before it is promoted.
    const receiptUrl = `${this.config.dashboard.url}/ledger_assets/${repoId}/static/${promotedAssetFilename(receiptObjectKey)}`;

    // Receipts don't get mobile directive-limit bypass treatment yet — no
    // caller of this workflow threads a platform through today.
    const committed = await this.ledgerEntryWriter.writeBulkEntries(
      identity.userId,
      ledgerOwner,
      ledgerName,
      [receiptTransaction(input, { meta: { receipt: receiptUrl } })],
      "web",
      false,
      false,
      { run },
    );

    await this.promoteCommittedReceipt(
      receiptObjectKey,
      `repo_${repoId}`,
      etag,
    );

    return {
      success: true,
      ...(committed.files !== undefined && { files: committed.files }),
      ...(committed.entryHashes !== undefined && {
        entryHashes: committed.entryHashes,
      }),
      ...(committed.commit && { commit: committed.commit }),
      ...(committed.validation !== undefined && {
        validation: committed.validation,
      }),
    };
  }
}
