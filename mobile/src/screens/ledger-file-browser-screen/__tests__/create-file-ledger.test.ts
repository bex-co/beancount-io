import { en } from "../../../translations/en";
import { filesScreen, settle } from "./fixtures/files-screen";

/**
 * w21/196: Create, then switch ledger before it finished: the success path
 * pushed the editor with only a path, and the editor reads its ledger from
 * the selection, so it opened (and could save) the other ledger's file.
 */
describe("Create file after a ledger switch", () => {
  const during = async (
    change: () => void,
    at: { ledger: string; shown: boolean },
  ) => {
    let answer!: () => void;
    const held = new Promise<void>((resolve) => (answer = resolve));
    const included: string[] = [];
    const screen = filesScreen({
      ledger: () => at.ledger,
      focused: () => at.shown,
      modules: {
        "@/generated-graphql/graphql": {
          useGetLedgerDirContentQuery: () => ({ loading: false }),
          useCreateLedgerFileMutation: () => [() => held.then(() => ({}))],
          useDeleteLedgerFileMutation: () => [],
        },
        "./include-new-file": {
          canIncludeNewFile: () => true,
          includeInEntryPoint: async (_client: unknown, ledgerId: string) =>
            included.push(ledgerId),
        },
      },
    });
    screen.openDialog().onConfirm("notes.bean");
    change();
    answer();
    await settle();
    return { ...screen, included };
  };

  it("opens the editor only if still in the ledger and on the screen", async () => {
    const at = () => ({ ledger: "alice/books", shown: true });
    const stayed = await during(() => undefined, at());
    expect(stayed.opened).toEqual(["notes.bean"]);
    const other = at();
    const switched = await during(() => (other.ledger = "bob/taxes"), other);
    const left = at();
    const gone = await during(() => (left.shown = false), left);
    for (const { opened, messages, included } of [switched, gone]) {
      expect(opened).toEqual([]);
      expect(messages()).toEqual(["ledgerCreateFileSuccessIn"]);
      expect(included).toEqual(["alice/books"]);
    }
  });

  it("names the ledger the file was created in", () => {
    expect(en.ledgerCreateFileSuccessIn).toBe("Created {{name}} in {{ledger}}");
  });
});
