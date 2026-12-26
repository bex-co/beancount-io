import Router from "@koa/router";
import { entryCount } from "@/features/ledger/utils/entry-count";
import { authMiddleware } from "@/server/auth";
import { successResponse } from "@/server/envelope";
import { intQuery, strQuery, boolQuery } from "./query-params";
import { readBase } from "./read-base";
import { ledgerIdOf, servicesForRequest } from "./service-context";
import type {
  CustomSubtype,
  DirectiveType,
  DocumentSubtype,
  TransactionSubtype,
} from "@/foundation/ledger-api-types";

function listQuery(value: string | string[] | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value : [value];
}

export function setJournalHandler(router: Router): void {
  const base = "/journal/:owner/:repo_name";

  // operationId: getJournal — wire {items, total, is_empty, date_range}
  router.get(base, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    const result = await journal.getJournal({
      ledgerId: ledgerIdOf(ctx),
      userId: undefined,
      query: {
        account: strQuery(ctx.query.account),
        filter: strQuery(ctx.query.filter),
        time: strQuery(ctx.query.time),
        offset: intQuery(ctx.query.offset),
        limit: intQuery(ctx.query.limit),
        directiveTypes: listQuery(ctx.query.directive_types) as
          DirectiveType[] | undefined,
        transactionSubtypes: listQuery(ctx.query.transaction_subtypes) as
          TransactionSubtype[] | undefined,
        documentSubtypes: listQuery(ctx.query.document_subtypes) as
          DocumentSubtype[] | undefined,
        customSubtypes: listQuery(ctx.query.custom_subtypes) as
          CustomSubtype[] | undefined,
        includeSource: boolQuery(ctx.query.include_source),
      },
    });
    ctx.body = successResponse({
      items: result.data,
      total: result.total,
      is_empty: result.is_empty,
      date_range: result.date_range,
    });
  });

  // operationId: plaintextJournal — wire {content, total, truncated}
  router.get(`${base}/plaintext`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    ctx.body = successResponse(
      await journal.plaintextJournal({
        ledgerId: ledgerIdOf(ctx),
        userId: undefined,
        query: {
          account: strQuery(ctx.query.account),
          filter: strQuery(ctx.query.filter),
          time: strQuery(ctx.query.time),
          limit: intQuery(ctx.query.limit),
          offset: intQuery(ctx.query.offset),
        },
      }),
    );
  });

  // operationId: getAccountJournal
  router.get(`${base}/account-journal`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    ctx.body = successResponse(
      await journal.getAccountJournal({
        ledgerId: ledgerIdOf(ctx),
        userId: undefined,
        query: {
          account: strQuery(ctx.query.account) ?? "",
          filter_account: strQuery(ctx.query.filter_account),
          filter: strQuery(ctx.query.filter),
          time: strQuery(ctx.query.time),
          offset: intQuery(ctx.query.offset),
          limit: intQuery(ctx.query.limit),
          with_children: boolQuery(ctx.query.with_children),
          conversion: strQuery(ctx.query.conversion),
          register: boolQuery(ctx.query.register),
          directiveTypes: listQuery(ctx.query.directive_types) as
            DirectiveType[] | undefined,
          transactionSubtypes: listQuery(ctx.query.transaction_subtypes) as
            TransactionSubtype[] | undefined,
          documentSubtypes: listQuery(ctx.query.document_subtypes) as
            DocumentSubtype[] | undefined,
          customSubtypes: listQuery(ctx.query.custom_subtypes) as
            CustomSubtype[] | undefined,
        },
      }),
    );
  });

  // operationId: getContext — wire {entry, balances_before, balances_after, sha256sum, slice}
  router.get(`${base}/context/:entry_hash`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    ctx.body = successResponse(
      await journal.getContext({
        ledgerId: ledgerIdOf(ctx),
        userId: undefined,
        entryHash: ctx.params.entry_hash,
      }),
    );
  });

  // operationId: updateSourceSlice — wire {message, entry_hash, new_entry_hash, new_sha256sum, files, errors_before, errors_after, new_errors};
  // entry_hash is the entry's NEW content-derived identity after the edit;
  // new_entry_hash repeats it explicitly for clients keying off a named field.
  router.put(`${base}/source-slice`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    const body = (ctx.request.body ?? {}) as {
      entry_hash: string;
      sha256sum: string;
      new_content: string;
      allowInvalid?: boolean | null;
      dryRun?: boolean | null;
      base?: unknown;
    };
    const dryRun = body.dryRun === true;
    const result = await journal.updateSourceSlice({
      ledgerId: ledgerIdOf(ctx),
      userId: "",
      entryHash: body.entry_hash,
      sha256sum: body.sha256sum,
      newContent: body.new_content,
      allowInvalid: body.allowInvalid === true,
      dryRun,
      base: readBase(body.base),
    });
    const preview = dryRun && !result.commit;
    // Text the engine does not read as an entry leaves the entry no hash,
    // and the request's names nothing afterwards (w31-routine/636).
    const noEntry =
      result.newEntryHash === null
        ? preview
          ? ", but the new text is not read as an entry, so it would have no hash"
          : ", but the new text is not read as an entry, so it has no hash: fix it by editing its file"
        : "";
    ctx.body = successResponse({
      // Python fava-slim template: f"Updated entry {entry_hash}"
      message: `${preview ? "Would update" : "Updated"} entry ${body.entry_hash}${noEntry}`,
      entry_hash: result.entryHash,
      new_entry_hash: result.newEntryHash,
      new_sha256sum: result.newSha256sum,
      unchanged: result.unchanged,
      files: result.files,
      errors_before: result.validation.errorsBefore,
      errors_after: result.validation.errorsAfter,
      new_errors: result.validation.newErrors,
      ...(result.commit ? { commit: result.commit } : {}),
      ...(preview ? { preview: result.preview } : {}),
    });
  });

  // operationId: deleteSourceSlice — wire {message, entry_hash, files, errors_before, errors_after, new_errors}
  router.delete(`${base}/source-slice`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    const body = (ctx.request.body ?? {}) as {
      entry_hash: string;
      sha256sum: string;
      allowInvalid?: boolean | null;
      dryRun?: boolean | null;
      base?: unknown;
    };
    const dryRun = body.dryRun === true;
    const result = await journal.deleteSourceSlice({
      ledgerId: ledgerIdOf(ctx),
      userId: "",
      entryHash: body.entry_hash,
      sha256sum: body.sha256sum,
      allowInvalid: body.allowInvalid === true,
      dryRun,
      base: readBase(body.base),
    });
    const preview = dryRun && !result.commit;
    ctx.body = successResponse({
      // Python fava-slim template: f"Deleted entry {entry_hash}"
      message: preview
        ? `Would delete entry ${body.entry_hash}`
        : `Deleted entry ${body.entry_hash}`,
      entry_hash: result.entryHash,
      files: result.files,
      errors_before: result.validation.errorsBefore,
      errors_after: result.validation.errorsAfter,
      new_errors: result.validation.newErrors,
      ...(result.commit ? { commit: result.commit } : {}),
      ...(preview ? { preview: result.preview } : {}),
    });
  });

  // operationId: deleteMultiSourceSlices — wire {message, deleted_hashes, files, errors_before, errors_after, new_errors}
  // `files` names each file the write rewrote, once (w23-routine/042).
  router.delete(`${base}/source-slices`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    const body = (ctx.request.body ?? {}) as {
      entries: { entry_hash: string; sha256sum: string }[];
      allowInvalid?: boolean | null;
      dryRun?: boolean | null;
      base?: unknown;
    };
    const dryRun = body.dryRun === true;
    const result = await journal.deleteMultiSourceSlices({
      ledgerId: ledgerIdOf(ctx),
      userId: "",
      allowInvalid: body.allowInvalid === true,
      dryRun,
      base: readBase(body.base),
      entries: (body.entries ?? []).map((e) => ({
        entryHash: e.entry_hash,
        sha256sum: e.sha256sum,
      })),
    });
    const count = result.deletedHashes.length;
    const preview = dryRun && !result.commit;
    ctx.body = successResponse({
      // Python: f"Deleted {n} entries: {', '.join(deleted_hashes)}"
      message: preview
        ? `Would delete ${entryCount(count)}: ${result.deletedHashes.join(", ")}`
        : `Deleted ${entryCount(count)}: ${result.deletedHashes.join(", ")}`,
      deleted_hashes: result.deletedHashes,
      files: result.files,
      errors_before: result.validation.errorsBefore,
      errors_after: result.validation.errorsAfter,
      new_errors: result.validation.newErrors,
      ...(result.commit ? { commit: result.commit } : {}),
      ...(preview ? { preview: result.preview } : {}),
    });
  });

  // operationId: moveSourceSlices — wire {message, moved_hashes, include_added, files, preview, errors_before, errors_after, new_errors, commit?} (w1/m45)
  router.post(`${base}/move-source-slices`, authMiddleware, async (ctx) => {
    const { journal } = servicesForRequest(ctx);
    const body = (ctx.request.body ?? {}) as {
      entries?: { entry_hash: string; sha256sum: string }[];
      to_path?: string;
      include_from?: string | null;
      allowInvalid?: boolean | null;
      dryRun?: boolean | null;
    };
    const result = await journal.moveSourceSlices({
      ledgerId: ledgerIdOf(ctx),
      userId: "",
      entries: (body.entries ?? []).map((e) => ({
        entryHash: e.entry_hash,
        sha256sum: e.sha256sum,
      })),
      toPath: body.to_path ?? "",
      ...(body.include_from ? { includeFrom: body.include_from } : {}),
      allowInvalid: body.allowInvalid === true,
      dryRun: body.dryRun === true,
    });
    ctx.body = successResponse({
      message: result.message,
      moved_hashes: result.movedHashes,
      include_added: result.includeAdded,
      files: result.files,
      preview: result.preview,
      errors_before: result.validation.errorsBefore,
      errors_after: result.validation.errorsAfter,
      new_errors: result.validation.newErrors,
      ...(result.commit ? { commit: result.commit } : {}),
    });
  });
}
