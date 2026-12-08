/**
 * Zod schema for inline row editing validation
 */

import { z } from "zod";
import {
  parseDate,
  parseAmount,
  validatePayee,
  validateDescription,
} from "./csv-validator";

/**
 * The parser's decision for the row's columns: the amount column's decimal
 * mark, or that it mixes both, whether the date column mixes day-first and
 * month-first dates, and whether the file has no payee column. The parser
 * refuses both mixes; a file without a payee column needs no payee.
 */
type ColumnConvention = {
  decimalComma?: boolean;
  decimalMixed?: boolean;
  dateMixedOrder?: boolean;
  payeeOptional?: boolean;
};

/**
 * Schema for a single editable row. The amount is read with its column's
 * convention, the same rule `buildParsedRow` and Configure apply, so a
 * comma-decimal `-4,50` the parser accepted is not flagged here (w3-routine/644).
 */
export const createEditableRowSchema = ({
  decimalComma = false,
  decimalMixed = false,
  dateMixedOrder = false,
  payeeOptional = false,
}: ColumnConvention = {}) =>
  z.object({
    date: z
      .string()
      .min(1, "importer.validation.dateRequired")
      .superRefine((val: string, ctx) => {
        const result = parseDate(val);
        if (result.valid) return;
        // A well-formed day that is not on the calendar is not a format
        // mistake: `2026-02-30` already reads YYYY-MM-DD (w2/106). A date
        // its column cannot order is neither (w5/1481).
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: dateMixedOrder
            ? "importer.validation.dateMixedOrder"
            : result.reason === "value"
              ? "importer.validation.invalidDateValue"
              : "importer.validation.invalidDateFormat",
        });
      }),

    payee: payeeOptional
      ? z.string()
      : z
          .string()
          .min(1, "importer.validation.payeeRequired")
          .refine((val: string) => validatePayee(val).valid, {
            message: "importer.validation.payeeRequired",
          }),

    description: z
      .string()
      .min(1, "importer.validation.descriptionRequired")
      .refine((val: string) => validateDescription(val).valid, {
        message: "importer.validation.descriptionRequired",
      }),

    amount: z
      .string()
      .min(1, "importer.validation.amountRequired")
      .superRefine((val: string, ctx) => {
        if (decimalMixed) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            message: "importer.validation.amountMixedDecimals",
          });
          return;
        }
        const result = parseAmount(val, { decimalComma });
        if (result.valid) return;
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message:
            result.reason === "unsupported-precision"
              ? "importer.validation.amountUnsupportedPrecision"
              : "importer.validation.amountInvalid",
        });
      }),
  });

/** A dot-decimal row's schema. */
export const editableRowSchema = createEditableRowSchema();

/**
 * Schema for the full form with array of rows
 */
export const previewTableFormSchema = z.object({
  rows: z.array(editableRowSchema),
});

/**
 * Type inference for form data
 */
export type EditableRowData = z.infer<typeof editableRowSchema>;
export type PreviewTableFormData = z.infer<typeof previewTableFormSchema>;
export type ImporterValidationKey =
  | "importer.validation.dateRequired"
  | "importer.validation.invalidDateFormat"
  | "importer.validation.invalidDateValue"
  | "importer.validation.dateMixedOrder"
  | "importer.validation.payeeRequired"
  | "importer.validation.descriptionRequired"
  | "importer.validation.amountRequired"
  | "importer.validation.amountInvalid"
  | "importer.validation.amountMixedDecimals"
  | "importer.validation.amountUnsupportedPrecision";
