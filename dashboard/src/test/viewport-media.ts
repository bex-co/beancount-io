/** Model the width queries used by the responsive layout in jsdom. */
export function matchesViewport(query: string, initialFontSize = 16): boolean {
  const width = /\((min|max)-width:\s*(\d+(?:\.\d+)?)(px|rem)\)/.exec(query);
  if (!width) return false;

  const [, limit, amount, unit] = width;
  const breakpoint = Number(amount) * (unit === "rem" ? initialFontSize : 1);
  return limit === "min"
    ? window.innerWidth >= breakpoint
    : window.innerWidth <= breakpoint;
}
