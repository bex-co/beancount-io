/**
 * Hook for LLM-based file parsing
 *
 * Updated to use temporary asset upload for better performance and reliability
 * Supports any file format - backend determines media type from uploaded asset
 */

import { useCallback } from "react";
import { useMutation } from "@apollo/client/react";
import { ParseFileDocument } from "@/graphql/definitions";
import type { FileFormat, CSVParseResult } from "../types";
import { useTempAssetUpload } from "@/common/hooks/use-temp-asset-upload";
import { useStaysOnPage } from "@/common/lib/router/leave-question";
import { createParsedRowId } from "../utils/csv-validator";

/**
 * Most files are read in 10-30 seconds, but a long statement's rows take
 * minutes to write out, and only the finished answer can say that it has too
 * many for one import. Giving up sooner loses that answer, not its cost.
 */
const PARSE_TIMEOUT_MS = 5 * 60_000;

export function useLLMParser() {
  const [parseFileMutation] = useMutation(ParseFileDocument);
  const { uploadFile } = useTempAssetUpload();
  const staysOnPage = useStaysOnPage();

  /** `null` when the user left during the upload: the file was not read. */
  const parseFile = useCallback(
    async (file: File, format: FileFormat): Promise<CSVParseResult | null> => {
      const stays = staysOnPage();
      // Step 1: Upload file as temporary asset (best practice for GraphQL file uploads)
      // Backend will retrieve media type from temporary asset metadata
      const { objectKey } = await uploadFile(file);
      if (!(await stays())) return null;

      // Step 2: Call GraphQL mutation with temporary asset object key
      const result = await parseFileMutation({
        variables: {
          s3ObjectKey: objectKey,
          fileFormat: format, // Pass format directly as string
        },
        context: {
          fetchOptions: {
            signal: AbortSignal.timeout(PARSE_TIMEOUT_MS),
          },
        },
      });

      // Apollo Client will throw if there's a GraphQL error, so we can safely access data
      const graphqlRows = result.data?.parseFile?.rows;
      if (!graphqlRows) {
        throw new Error("No result returned from LLM parsing");
      }

      // Convert GraphQL response to CSVParseResult format
      // LLM returns clean data, so all rows are valid (no errors)
      const rows = graphqlRows.map((row) => ({
        id: createParsedRowId(),
        date: row.date,
        payee: row.payee,
        description: row.description,
        amount: row.amount,
        amountInput: String(row.amount),
        errors: undefined, // LLM parser doesn't return errors
      }));

      return {
        rows,
        validCount: rows.length,
        errorCount: 0,
        hasErrors: false,
      };
    },
    [uploadFile, staysOnPage, parseFileMutation],
  );

  return { parseFile };
}
