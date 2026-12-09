import type { DirectiveJson, FileMap } from "@rustledger/wasm";
import { directiveAccounts } from "@/foundation/rustledger/auto-accounts";
import { withDeclarationsRecovered } from "@/foundation/rustledger/parseable-files";
import { getDirectiveSourceLocation } from "@/foundation/rustledger/plugins/provenance";
import { loadedFiles } from "@/foundation/rustledger/source-slice";
import {
  accountRootChanges,
  DEFAULT_ROOTS,
  type RootAccountOption,
} from "@/foundation/rustledger/stock-account-names";
import { withStrayQuotesMasked } from "@/foundation/rustledger/stray-quotes";
import { BadUserInputError } from "@/shared/errors";

type RootOptions = Record<RootAccountOption, string>;
const ROOT_OPTIONS = Object.keys(DEFAULT_ROOTS) as RootAccountOption[];

export function rootOptionLines(
  roots: RootOptions,
  previous?: RootOptions,
): string {
  return ROOT_OPTIONS.filter((name) => roots[name] !== previous?.[name])
    .map((name) => `option "${name}" "${roots[name]}"\n`)
    .join("");
}

/**
 * An include starts with the default parser roots and can change them on any
 * line. Record which option names each spelling so a flat export can change
 * the parser's roots without reclassifying an account.
 */
export function plaintextJournalRoots(files: FileMap, entryPoint: string) {
  const changesByFile = new Map<
    string,
    ReturnType<typeof accountRootChanges>
  >();
  const optionsByRoot = new Map<string, Set<RootAccountOption>>(
    ROOT_OPTIONS.map((name) => [DEFAULT_ROOTS[name], new Set([name])]),
  );
  for (const path of loadedFiles(files, entryPoint)) {
    const source = files[path]!;
    if (!source.includes('"name_')) continue;
    const changes = accountRootChanges(
      withDeclarationsRecovered(withStrayQuotesMasked(source)),
    );
    changesByFile.set(path, changes);
    for (const { name, value } of changes) {
      const options = optionsByRoot.get(value) ?? new Set<RootAccountOption>();
      options.add(name);
      optionsByRoot.set(value, options);
    }
  }
  const needsSource = [...optionsByRoot.values()].some(
    (options) => options.size > 1,
  );

  return {
    needsSource,
    forDirective(directive: DirectiveJson, original: RootOptions): RootOptions {
      const accounts = [...new Set(directiveAccounts(directive))];
      const roots = new Set(
        accounts.map((account) => account.split(":", 1)[0]!),
      );
      if ([...roots].every((root) => Object.values(original).includes(root))) {
        return original;
      }
      // When two options use the same spelling, prefer the actual scope
      // that parsed this entry if it can read all the entry's accounts.
      const location = needsSource
        ? getDirectiveSourceLocation(directive)
        : undefined;
      if (location) {
        const scoped: RootOptions = { ...DEFAULT_ROOTS };
        for (const { line, name, value } of changesByFile.get(
          location.filename,
        ) ?? []) {
          if (line >= location.lineno) break;
          scoped[name] = value;
        }
        if ([...roots].every((root) => Object.values(scoped).includes(root))) {
          return scoped;
        }
      }

      // Generated entries, such as time-window opening balances, may lack a
      // source line. Use the final options and any unambiguous root spellings.
      const needed = { ...original };
      const used = new Map<RootAccountOption, string>();
      for (const root of roots) {
        const options = optionsByRoot.get(root);
        const name =
          options?.size === 1
            ? options.values().next().value
            : ROOT_OPTIONS.find((option) => original[option] === root);
        const previous = name === undefined ? undefined : used.get(name);
        if (
          name === undefined ||
          (previous !== undefined && previous !== root)
        ) {
          throw new BadUserInputError(
            `Cannot export these accounts together with the ledger’s root names: ${accounts.sort().join(", ")}.`,
          );
        }
        needed[name] = root;
        used.set(name, root);
      }
      return needed;
    },
  };
}
