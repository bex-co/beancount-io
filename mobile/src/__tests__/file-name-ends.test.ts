import { isolatePath } from "../common/bidi";
import { breakablePath } from "../common/breakable-path";
import {
  brokenLabels,
  drawnText,
} from "../common/__tests__/fixtures/account-text";
import {
  loadScreen,
  type Node,
} from "../common/__tests__/fixtures/render-screen";
import {
  prefersStackedLayout,
  relaxLineHeights,
} from "../common/theme/dynamic-type";
import { en } from "../translations/en";

// w23-routine/522: Files cut a name at its end, so two monthly statements read
// `chase-checking-statement-2026-0…` alike, each beside its own Delete. A cut
// in the middle keeps the month at the ordinary sizes. At AX2 about 16 letters
// fit, and `.beancount` names cut that way still read "chase-c…ancount" alike,
// in Files and in a commit's files, so there the whole name wraps.

const ZWSP = "\u200B";
const ORDINARY = [0.82, 1, 1.353];
const ACCESSIBILITY = [1.786, 2.143, 3.12];
const JANUARY = "chase-checking-statement-2026-01.beancount";
const NOVEMBER = "chase-checking-statement-2026-11.beancount";

const t = (key: string, params?: Record<string, unknown>) =>
  String((en as unknown as Record<string, string>)[key]).replace(
    /{{(\w+)}}/g,
    (_match, name: string) => String(params?.[name]),
  );

let fontScale = 1;
const styles = new Proxy({}, { get: (_target, name) => ({ name }) });
const common = {
  "react-native": {
    StyleSheet: { create: (sheet: unknown) => sheet, hairlineWidth: 1 },
    Text: "Text",
    TouchableOpacity: "TouchableOpacity",
    View: "View",
    ScrollView: "ScrollView",
    useWindowDimensions: () => ({ fontScale }),
  },
  "@/common/hooks/use-theme-style": { useThemeStyle: () => styles },
  "@/common/hooks": { useThemeStyle: () => styles },
  "@/common/hooks/use-translations": {
    useTranslations: () => ({ t, locale: "en" }),
  },
  "@/common/theme": {
    prefersStackedLayout,
    relaxLineHeights: (sheet: Record<string, object>, scale: number) =>
      Object.keys(sheet).length ? relaxLineHeights(sheet, scale) : sheet,
    useTheme: () => ({ colorTheme: {} }),
  },
};

const styled = (name: string) => (node: Node) =>
  node.type === "Text" && node.props.style?.name === name;

/** The Text cuts its one line in the middle and draws the name as it is. */
function expectMiddleCut(text: Node, name: string) {
  expect(text.props.numberOfLines).toBe(1);
  expect(text.props.ellipsizeMode).toBe("middle");
  expect(drawnText(text)).toBe(name);
}

/** The Text wraps the whole name, breaking between its parts. */
function expectWhole(text: Node, name: string) {
  expect(text.props.numberOfLines).toBe(undefined);
  expect(drawnText(text)).toBe(breakablePath(name));
  expect(drawnText(text).split(ZWSP).join("")).toBe(name);
}

describe("a Files row's name", () => {
  const row = loadScreen({
    file: "screens/ledger-file-browser-screen/index.tsx",
    component: "FileRow",
    real: ["@/common/breakable-path", "@/common/ledger-file-types", "./utils"],
    modules: common,
  });
  const render = (name: string, type = "file") => {
    const tree = row.render({
      entry: { name, path: `statements/${name}`, type, size: 1, sha: "a" },
      onPress: () => {},
      onDelete: () => {},
      deleting: false,
      canWrite: true,
    });
    return { tree, name: row.find(styled("rowLabel")) };
  };
  const NAMES: [string, string?][] = [
    [JANUARY],
    ["statement (final copy) [v2] 2026-01.bean"],
    ["statement-import-without-an-extension-2026-01"],
    ["三井住友銀行普通預金口座取引明細書二〇二六年01月.bean"],
    ["صورت-حساب-بانک-ملی-شعبه-مرکزی-تهران-۱۴۰۴-۰۱.bean"],
    // Not openable: the name is over its "Can't be opened" note.
    ["chase-checking-statement-2026-01.pdf"],
    ["archive-of-every-bank-statement-2026-01", "dir"],
    ["main.bean"],
  ];

  it("keeps both its ends at the ordinary sizes, a folder's too", () => {
    for (fontScale of ORDINARY) {
      for (const [name, type] of NAMES) {
        expectMiddleCut(render(name, type).name, name);
      }
    }
  });

  it("is whole at the accessibility sizes, a folder's too", () => {
    for (fontScale of ACCESSIBILITY) {
      for (const [name, type] of NAMES) {
        expectWhole(render(name, type).name, name);
      }
    }
  });

  it("is spoken in full, without the breaks, at every size", () => {
    for (fontScale of [...ORDINARY, ...ACCESSIBILITY]) {
      const { tree } = render(JANUARY);
      expect(brokenLabels(tree)).toEqual([]);
      expect(
        row
          .findAll((node) => node.type === "TouchableOpacity")
          .map((node) => node.props.accessibilityLabel),
      ).toEqual([`${JANUARY}, file`, `Delete ${JANUARY}`]);
    }
  });
});

describe("a commit's file rows", () => {
  const RTL = "documents/بانک/صورت-حساب-۰۱.bean";
  const OLD = "renames/chase-checking-statement-draft-2026-03.bean";
  const NEW = "renames/chase-checking-statement-final-2026-03.bean";
  const paths = [`books/${JANUARY}`, `books/${NOVEMBER}`, RTL, NEW];
  const edited = (path: string) =>
    `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1,2 @@\n x\n+y`;
  const screen = loadScreen({
    file: "screens/commit-detail-screen/commit-detail-screen.tsx",
    component: "CommitDetailScreenImpl",
    real: ["@/common/bidi", "@/common/breakable-path", "./diff-utils"],
    modules: {
      ...common,
      "@/common/graphql-error-codes": { graphQLErrorCodes: () => [] },
      "@/screens/notifications-screen/formatting": {
        formatCommitAuthorLine: () => "someone",
        splitCommitMessage: (subject: string) => ({ subject, body: null }),
      },
      "@/generated-graphql/graphql": {
        useGetCommitDetailsQuery: () => ({
          loading: false,
          data: {
            getCommitDetails: {
              message: "edit",
              author: { name: "someone", date: "2026-12-25T00:00:00Z" },
              stats: { additions: 3, deletions: 0 },
              files: paths.map((filename) => ({
                filename,
                additions: 1,
                deletions: 0,
              })),
              diff: [
                ...paths.slice(0, 3).map(edited),
                `diff --git a/${OLD} b/${NEW}`,
                "similarity index 100%",
                `rename from ${OLD}`,
                `rename to ${NEW}`,
              ].join("\n"),
            },
          },
        }),
      },
    },
  });
  const render = () => {
    const tree = screen.render({ sha: "abc1234", ledgerId: "qa/books" });
    return {
      tree,
      names: screen.findAll(styled("fileName")),
      notes: screen.findAll(styled("fileStatus")),
    };
  };

  it("keep both ends of a path, and of a renamed file's old one", () => {
    for (fontScale of ORDINARY) {
      const { names, notes } = render();
      expect(names.length).toBe(paths.length);
      names.forEach((name, i) => expectMiddleCut(name, isolatePath(paths[i])));
      expect(notes.length).toBe(1);
      expectMiddleCut(notes[0], `Renamed from ${OLD}`);
    }
  });

  it("are whole at the accessibility sizes", () => {
    for (fontScale of ACCESSIBILITY) {
      const { tree, names, notes } = render();
      expect(names.length).toBe(paths.length);
      names.forEach((name, i) => {
        expect(name.props.numberOfLines).toBe(undefined);
        expect(drawnText(name)).toBe(isolatePath(breakablePath(paths[i])));
        expect(drawnText(name).split(ZWSP).join("")).toBe(
          isolatePath(paths[i]),
        );
      });
      expectWhole(notes[0], `Renamed from ${OLD}`);
      expect(brokenLabels(tree)).toEqual([]);
    }
  });
});

describe("breakablePath", () => {
  const parts = (path: string) => breakablePath(path).split(ZWSP);

  it("breaks between the parts of a name, never inside one", () => {
    // iOS breaks no line between a hyphen and a digit: the month itself was
    // split, "statement-2026-1" / "1.beancount".
    expect(parts(NOVEMBER)).toEqual([
      "chase-",
      "checking-",
      "statement-",
      "2026-",
      "11.beancount",
    ]);
    expect(parts("bank_statement_2026_01.bean")).toEqual([
      "bank_",
      "statement_",
      "2026_",
      "01.bean",
    ]);
    expect(parts("2026/q1/01-january.bean")).toEqual([
      "2026/",
      "q1/",
      "01-",
      "january.bean",
    ]);
  });

  it("keeps a run of marks together and adds nothing at the end", () => {
    expect(parts("2026--_draft-")).toEqual(["2026--_", "draft-"]);
    for (const name of ["main.bean", "家計簿.bean", "Makefile", "-", ""]) {
      expect(breakablePath(name)).toBe(name);
    }
  });
});
