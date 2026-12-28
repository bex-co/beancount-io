import { useIsDarkTheme } from "@/common/providers/theme-provider";

/**
 * The Monaco theme every ledger editor uses (Files, New File, Entry Context,
 * Delete Account): the Beancount themes `registerBeancountLanguage` defines,
 * so a date or a currency has one colour wherever it is shown. Monaco's stock
 * `light` drew every date in its error-like red and left currencies and tags
 * black (w5/1296).
 *
 * Any file uses them, not only a ledger: they set the editor's background to
 * the app's surface (the stock themes read as a second panel), and their
 * rules colour Beancount tokens only, so a README or a config keeps Monaco's
 * own colours. The Query page is not a ledger editor and keeps the stock
 * themes.
 */
export const useBeancountEditorTheme = () =>
  useIsDarkTheme() ? "beancount-dark" : "beancount-light";
