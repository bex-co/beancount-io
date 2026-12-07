/**
 * The filter's top-level terms, split where the filter language reads
 * juxtaposition (AND): at whitespace outside quotes and parentheses, `any(…)`
 * and `all(…)` included. `or` reports a top-level `,`, which joins
 * alternatives and binds looser than AND.
 */
function topLevelTerms(filter: string): { terms: string[]; or: boolean } {
  const terms: string[] = [];
  let term = "";
  let depth = 0;
  let quote: string | null = null;
  let or = false;
  for (const char of filter) {
    if (quote) {
      if (char === quote) quote = null;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === "(") {
      depth += 1;
    } else if (char === ")") {
      depth = Math.max(0, depth - 1);
    } else if (depth === 0 && /\s/.test(char)) {
      if (term) terms.push(term);
      term = "";
      continue;
    } else if (depth === 0 && char === ",") {
      or = true;
    }
    term += char;
  }
  if (term) terms.push(term);
  return { terms, or };
}

/**
 * The filter narrowed by one more term, as a click on a `#tag` in Fava's
 * journal adds it: `payee:"x"` and `#a` give `payee:"x" #a`. A filter with an
 * OR is grouped first, or `#a, #b #c` would read as `#a, (#b #c)`. A filter
 * that already requires the term comes back unchanged.
 */
export function addFilterTerm(filter: string, term: string): string {
  const current = filter.trim();
  if (!current) return term;
  const { terms, or } = topLevelTerms(current);
  if (or) return `(${current}) ${term}`;
  return terms.includes(term) ? current : `${current} ${term}`;
}
