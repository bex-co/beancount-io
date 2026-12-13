/**
 * Text lower-cased for a case-insensitive comparison, with the Greek final
 * sigma ς as σ. `toLowerCase` turns a capital Σ into ς at the end of a word
 * and σ elsewhere, looking through the colon, and Hermes on the device and V8
 * in the unit runner apply that rule differently, so "ΠΕΙΡΑΙΩΣ" and
 * `Assets:Bank:ΠΕΙΡΑΙΩΣ:Checking` could lower-case to two spellings. Unicode
 * case folding maps ς to σ; one unit for one, so every index holds. The
 * dashboard's search does the same (`lowercaseSearchText`).
 *
 * Import-free so the unit runner can load it.
 */
export function foldCase(text: string): string {
  return text.toLowerCase().replace(/ς/gu, "σ");
}
