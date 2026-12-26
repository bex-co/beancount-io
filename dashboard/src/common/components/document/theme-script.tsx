import script from "./theme-script.js.txt?raw";

/**
 * Applies the reader's theme before first paint. `nonce` is the request's
 * (see ShellComponent); browsers hide a nonce attribute once the page has
 * parsed, so the hydrated element never matches it.
 */
export function ThemeScript({ nonce }: { nonce: string | undefined }) {
  return (
    <script
      nonce={nonce}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  );
}
