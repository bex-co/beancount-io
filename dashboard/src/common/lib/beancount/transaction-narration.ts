const MARKER = /^[#^][A-Za-z0-9_./-]+$/;

export function splitTransactionNarration(narration: string | undefined) {
  const tags: string[] = [];
  const links: string[] = [];
  // Keep the whitespace between the narration's words as it was entered.
  const parts = narration?.trimEnd().split(/(\s+)/) ?? [];
  for (
    let last = parts.at(-1);
    last && MARKER.test(last);
    last = parts.at(-1)
  ) {
    const markers = last.startsWith("#") ? tags : links;
    markers.push(last.slice(1));
    parts.splice(-2);
  }
  return {
    narration: tags.length || links.length ? parts.join("") : narration,
    tags: tags.length ? tags.reverse() : undefined,
    links: links.length ? links.reverse() : undefined,
  };
}
