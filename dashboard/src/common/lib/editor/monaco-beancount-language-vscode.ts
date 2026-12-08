import type * as monaco from "monaco-editor";
import { registerBeancountCompletions } from "./monaco-beancount-completion";

/**
 * Beancount language configuration for Monaco Editor
 * Based on the official VS Code Beancount extension by Lencerf
 * Source: https://github.com/Lencerf/vscode-beancount
 */

export const beancountLanguageConfig: monaco.languages.LanguageConfiguration = {
  comments: {
    lineComment: ";",
  },
  brackets: [
    ["{", "}"],
    ["[", "]"],
    ["(", ")"],
  ],
  autoClosingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"' },
  ],
  surroundingPairs: [
    { open: "{", close: "}" },
    { open: "[", close: "]" },
    { open: "(", close: ")" },
    { open: '"', close: '"' },
  ],
  onEnterRules: [
    // Enter after a transaction's first line starts its postings, two spaces
    // in; Enter on an empty posting line ends them.
    {
      beforeText: /^\d{4}-\d{2}-\d{2}\s+(?:txn|[*!])(?:\s.*)?$/,
      afterText: /^\s*$/,
      action: {
        // `IndentAction.None`; Monaco's own values load only in the browser.
        indentAction: 0 as monaco.languages.IndentAction.None,
        appendText: "  ",
      },
    },
    {
      beforeText: /^\s+$/,
      afterText: /^\s*$/,
      action: {
        indentAction: 0 as monaco.languages.IndentAction.None,
        removeText: 2,
      },
    },
  ],
};

export const beancountTokenProvider: monaco.languages.IMonarchLanguage = {
  tokenPostfix: ".beancount",

  // The main tokenizer - matching Prism.js patterns from beancount-cms
  tokenizer: {
    root: [
      // A line Beancount skips whole (org headings and other non-directives),
      // so a `"` on it opens no string. `#` and a tag character is a tag,
      // which Beancount reads. The hosted ledger's `SKIPPED_LINE`
      // (backend-cluster/ledger, tag-lines.ts).
      [/^(?:[*:!&?%]|#(?![A-Za-z0-9_/.-])).*$/, "comment.beancount"],

      // Comments
      [/;.*/, "comment.beancount"],

      // Date (YYYY-MM-DD at line start) - alias: constant
      [/^\d{4}-\d{2}-\d{2}/, "constant.beancount"],

      // Account (full hierarchical) - alias: variable
      [
        /\b(Assets|Liabilities|Equity|Income|Expenses)(?::[A-Z0-9][A-Za-z0-9_-]*)+\b/,
        "variable.beancount",
      ],

      // Account root - alias: constant-language
      [
        /\b(Assets|Liabilities|Equity|Income|Expenses)\b/,
        "constant.language.beancount",
      ],

      // String (double-quoted, with escapes). It may span lines: `@string`
      // carries over to the next line until the closing quote.
      [/"/, { token: "string.beancount", bracket: "@open", next: "@string" }],

      // Currency (commodities) - alias: symbol
      [/\b[A-Z][A-Z0-9_'.-]*\b/, "symbol.beancount"],

      // Number (with optional commas and decimals) - alias: number
      [/[+-]?[0-9]+(?:,[0-9]{3})*(?:\.[0-9]*)?/, "number.beancount"],

      // Keywords (directives) - alias: keyword
      [
        /\b(include|plugin|pushtag|option|commodity|balance|open|close|pad|note|document|price|event|query|custom)\b/,
        "keyword.beancount",
      ],

      // Link (^something) - alias: symbol
      [/\^[A-Za-z0-9_-]+/, "symbol.beancount"],

      // Tag (#something) - alias: symbol
      [/#[A-Za-z0-9_-]+/, "symbol.beancount"],

      // Operators
      [/[+\-*/=]/, "operator.beancount"],

      // Whitespace
      { include: "@whitespace" },
    ],

    string: [
      [/[^\\"]+/, "string.beancount"],
      [/\\./, "string.escape.beancount"],
      [/"/, { token: "string.beancount", bracket: "@close", next: "@pop" }],
    ],

    whitespace: [
      [/[ \t\r\n]+/, "white.beancount"],
      [/;.*/, "comment.beancount"],
    ],
  },
};

/**
 * Theme rules matching Prism.js aliases from beancount-cms
 * Based on VS Code's default dark theme colors
 */
const beancountDarkThemeRules: monaco.editor.ITokenThemeRule[] = [
  // comment - italic green
  { token: "comment.beancount", foreground: "6A9955", fontStyle: "italic" },

  // constant (dates) - light blue
  { token: "constant.beancount", foreground: "4FC1FF" },

  // constant-language (account roots: Assets, Liabilities, etc.) - teal
  {
    token: "constant.language.beancount",
    foreground: "4EC9B0",
    fontStyle: "bold",
  },

  // variable (full account names) - light blue
  { token: "variable.beancount", foreground: "9CDCFE" },

  // string - orange
  { token: "string.beancount", foreground: "CE9178" },
  { token: "string.escape.beancount", foreground: "D7BA7D" },

  // symbol (currency, tags, links) - teal/yellow
  { token: "symbol.beancount", foreground: "DCDCAA" },

  // number - light green
  { token: "number.beancount", foreground: "B5CEA8" },

  // keyword (directives) - purple/bold
  { token: "keyword.beancount", foreground: "C586C0", fontStyle: "bold" },

  // operator - light gray
  { token: "operator.beancount", foreground: "D4D4D4" },
];

/**
 * Light theme rules matching Prism.js aliases
 */
const beancountLightThemeRules: monaco.editor.ITokenThemeRule[] = [
  // comment - italic green
  { token: "comment.beancount", foreground: "008000", fontStyle: "italic" },

  // constant (dates) - blue
  { token: "constant.beancount", foreground: "0000FF" },

  // constant-language (account roots) - dark teal
  {
    token: "constant.language.beancount",
    foreground: "267F99",
    fontStyle: "bold",
  },

  // variable (full account names) - dark blue
  { token: "variable.beancount", foreground: "001080" },

  // string - dark red
  { token: "string.beancount", foreground: "A31515" },
  { token: "string.escape.beancount", foreground: "EE0000" },

  // symbol (currency, tags, links) - brown
  { token: "symbol.beancount", foreground: "795E26" },

  // number - dark green
  { token: "number.beancount", foreground: "098658" },

  // keyword (directives) - purple/bold
  { token: "keyword.beancount", foreground: "AF00DB", fontStyle: "bold" },

  // operator - black
  { token: "operator.beancount", foreground: "000000" },
];

/**
 * The completion list on the app's own popover, with its green for matches
 * and the chosen row, in place of Monaco's blue. Hex of the style.css tokens
 * (popover, border, foreground, primary) or a step darker or lighter where
 * the chosen row needs contrast: Monaco takes no CSS variables.
 */
const SUGGEST_COLORS = {
  light: {
    "editorSuggestWidget.background": "#ffffff",
    "editorSuggestWidget.border": "#e0e0dd",
    "editorSuggestWidget.foreground": "#161a12",
    "editorSuggestWidget.highlightForeground": "#2b7e00",
    "editorSuggestWidget.selectedBackground": "#dfead3",
    "editorSuggestWidget.selectedForeground": "#161a12",
    "editorSuggestWidget.focusHighlightForeground": "#1f5c00",
  },
  dark: {
    "editorSuggestWidget.background": "#131713",
    "editorSuggestWidget.border": "#3a403a",
    "editorSuggestWidget.foreground": "#ebebe7",
    "editorSuggestWidget.highlightForeground": "#5fc535",
    "editorSuggestWidget.selectedBackground": "#2c3a26",
    "editorSuggestWidget.selectedForeground": "#ebebe7",
    "editorSuggestWidget.focusHighlightForeground": "#8be062",
  },
} as const;

// Track if language has been registered
let isRegistered = false;

/**
 * Register the Beancount language with Monaco Editor
 * Using patterns from the official VS Code Beancount extension
 */
export function registerBeancountLanguage(monacoInstance: typeof monaco) {
  // Only register once to avoid errors
  if (isRegistered) {
    return;
  }

  const monacoToUse = monacoInstance;

  try {
    // Register the language
    monacoToUse.languages.register({
      id: "beancount",
      extensions: [".bean", ".beancount"],
      aliases: ["Beancount", "beancount"],
    });

    // Set the language configuration
    monacoToUse.languages.setLanguageConfiguration(
      "beancount",
      beancountLanguageConfig,
    );

    // Set the token provider
    monacoToUse.languages.setMonarchTokensProvider(
      "beancount",
      beancountTokenProvider,
    );

    // Define custom theme for Beancount with dark theme
    // The editor sits on the page's own surface, so its background is the
    // app's `--background` (style.css, as hex: Monaco takes no CSS
    // variables). Monaco's charcoal and off-white read as a second panel.
    monacoToUse.editor.defineTheme("beancount-dark", {
      base: "vs-dark",
      inherit: true,
      rules: beancountDarkThemeRules,
      colors: {
        "editor.background": "#0b0e0b",
        "editorGutter.background": "#0b0e0b",
        // The stock dark-red error mark all but vanishes on this surface.
        "editorOverviewRuler.errorForeground": "#ff6b5e",
        ...SUGGEST_COLORS.dark,
      },
    });

    // Define custom theme for Beancount with light theme
    monacoToUse.editor.defineTheme("beancount-light", {
      base: "vs",
      inherit: true,
      rules: beancountLightThemeRules,
      colors: {
        "editor.background": "#ffffff",
        "editorGutter.background": "#ffffff",
        ...SUGGEST_COLORS.light,
      },
    });

    // Register folding range provider for org-mode style headers
    // Folds sections that start with *, **, ***, etc.
    monacoToUse.languages.registerFoldingRangeProvider("beancount", {
      provideFoldingRanges: (model) => {
        const ranges: monaco.languages.FoldingRange[] = [];
        const lineCount = model.getLineCount();
        const MAXDEPTH = 100;

        /**
         * Get the header level of a line (number of asterisks at start)
         * Returns MAXDEPTH if not a header line
         */
        function headerLevel(line: string): number {
          const match = /^\*+/.exec(line);
          return match ? match[0].length : MAXDEPTH;
        }

        for (let i = 1; i <= lineCount; i++) {
          const line = model.getLineContent(i);
          const level = headerLevel(line);

          // If this is a header line, find where this section ends
          if (level !== MAXDEPTH) {
            let end = i;

            // Look for the next header at the same or higher level
            for (let j = i + 1; j <= lineCount; j++) {
              const nextLine = model.getLineContent(j);
              const nextLevel = headerLevel(nextLine);

              if (nextLevel <= level) {
                // Found a header at same or higher level, stop here
                break;
              }
              end = j;
            }

            // Only create fold range if there's content to fold
            if (end > i) {
              ranges.push({
                start: i,
                end: end,
                kind: monacoToUse.languages.FoldingRangeKind.Region,
              });
            }
          }
        }

        return ranges;
      },
    });

    registerBeancountCompletions(monacoToUse);

    isRegistered = true;
  } catch (error) {
    console.error("Error registering Beancount language:", error);
  }
}
