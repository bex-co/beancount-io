import { filesScreen, find, settle, type Node } from "./fixtures/files-screen";

/**
 * w23-routine/457: New Ledger File stayed up when a link switched ledgers, and
 * Create then wrote the file into the ledger the link named.
 */
let ledgerId: string;
let created: { ledgerId: string; path: string }[];
let listings: ((entries: unknown[]) => void)[];
let create: () => Promise<void>;
let include: () => Promise<boolean>;
let screen: ReturnType<typeof filesScreen>;

const modules = {
  "@apollo/client": {
    useApolloClient: () => ({
      query: () =>
        new Promise((resolve) =>
          listings.push((getLedgerDirContent) =>
            resolve({ data: { getLedgerDirContent } }),
          ),
        ),
    }),
  },
  "@/generated-graphql/graphql": {
    useGetLedgerDirContentQuery: () => ({
      data: {
        getLedgerDirContent: [
          { name: "2026", path: "2026", type: "dir", size: 0, sha: "d" },
        ],
      },
      loading: false,
    }),
    useCreateLedgerFileMutation: () => [
      async ({ variables }: { variables: (typeof created)[number] }) => {
        created.push({ ledgerId: variables.ledgerId, path: variables.path });
        await create();
        return { data: { createLedgerFile: { path: variables.path } } };
      },
      { loading: false },
    ],
    useDeleteLedgerFileMutation: () => [],
  },
  "./include-new-file": {
    canIncludeNewFile: () => true,
    includeInEntryPoint: () => include(),
  },
};

beforeEach(() => {
  ledgerId = "alice/books";
  created = [];
  listings = [];
  create = async () => undefined;
  include = async () => true;
  screen = filesScreen({ ledger: () => ledgerId, modules });
});

describe("New Ledger File when the ledger changes under it", () => {
  it("creates the file in the ledger it was opened on", async () => {
    const dialog = screen.openDialog();
    expect(dialog.visible).toBe(true);
    dialog.onConfirm("notes.bean");
    await settle();
    expect(created).toEqual([{ ledgerId: "alice/books", path: "notes.bean" }]);
  });

  it("is gone as soon as the other ledger shows, and does not come back", () => {
    screen.openDialog();
    ledgerId = "bob/taxes";
    expect(screen.render().dialog.visible).toBe(false);
    ledgerId = "alice/books";
    expect(screen.render().dialog.visible).toBe(false);
  });

  it("creates nothing when the folder lookup ends after the switch", async () => {
    screen.openDialog().onConfirm("2026/notes.bean");
    await settle();
    expect(screen.render().dialog.busy).toBe(true);
    ledgerId = "bob/taxes";
    screen.render();
    listings.shift()!([]);
    await settle();
    expect(created).toEqual([]);
    expect(screen.render().dialog.busy).toBe(false);
  });
});

/**
 * w23-routine/485: Files showed nothing while a new file was created, and "+"
 * came back before main.bean was written, when a second Create still did
 * nothing.
 */
describe("Files while a new file is being created", () => {
  /** Whether "+" and the empty folder's button are off. */
  const buttonsOff = () => {
    const { tree } = screen.render();
    const empty = find(tree, "FlatList")!.props.ListEmptyComponent as Node;
    return [
      find(tree, "LedgerDrawerHeader")!.props.action.disabled,
      find(empty, "TouchableOpacity")!.props.disabled,
    ];
  };

  it("says so, with both buttons off, until main.bean is written", async () => {
    let written!: (included: boolean) => void;
    include = () => new Promise((resolve) => (written = resolve));
    screen.openDialog().onConfirm("notes.bean");
    expect(screen.messages()).toEqual(["saving"]);
    await settle();
    expect(screen.render().dialog.visible).toBe(false);
    expect(screen.messages()).toEqual(["saving"]);
    expect(buttonsOff()).toEqual([true, true]);
    expect(screen.opened).toEqual([]);

    written(true);
    await settle();
    expect(screen.messages()).toEqual(["ledgerCreateFileSuccess"]);
    expect(buttonsOff()).toEqual([false, false]);
    expect(screen.opened).toEqual(["notes.bean"]);
  });

  const failures: [string, () => void, string][] = [
    [
      "create",
      () => (create = () => Promise.reject(new Error("offline"))),
      "ledgerCreateFileFailed",
    ],
    [
      "include",
      () => (include = async () => false),
      "ledgerCreateFileIncludeFailed",
    ],
  ];
  for (const [step, fail, message] of failures) {
    it(`takes another file after a failed ${step}`, async () => {
      fail();
      screen.openDialog().onConfirm("notes.bean");
      expect(buttonsOff()).toEqual([true, true]);
      await settle();
      expect(screen.messages()).toEqual([message]);
      expect(buttonsOff()).toEqual([false, false]);

      screen.openDialog().onConfirm("more.bean");
      await settle();
      expect(created.map((file) => file.path)).toEqual([
        "notes.bean",
        "more.bean",
      ]);
    });
  }
});
