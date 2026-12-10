/** Give final and medial Greek sigma the same case-insensitive search key. */
export function lowercaseSearchText(text: string): string {
  return text.toLowerCase().replaceAll("ς", "σ");
}
