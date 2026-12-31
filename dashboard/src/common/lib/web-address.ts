/**
 * Whether a value someone else wrote is an absolute http(s) address, the only
 * kind a page links to: any other scheme, or a path on this site, stays text.
 */
export function isWebAddress(value: string): boolean {
  return /^https?:\/\//iu.test(value);
}
