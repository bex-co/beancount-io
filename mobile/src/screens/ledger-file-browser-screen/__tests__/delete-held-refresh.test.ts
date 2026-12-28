import {
  editorLockModules,
  pass,
  reset,
} from "../../../components/code-editor/__tests__/fixtures/editor-harness";
import { isConflictFailure } from "../../../common/ledger-conflict";
import { filesScreen, find } from "./fixtures/files-screen";

/**
 * w23-routine/556: a file delete waits for the list, so that the same row cannot
 * be deleted twice. When that read got no answer, Delete stayed off for every
 * file, and a refused delete did not say why. Runs the real screen.
 */
function openFiles(refuse?: Error) {
  reset();
  let alert: any[] = [];
  const files = ["a.bean", "b.bean"].map((path) => ({
    name: path,
    path,
    type: "file",
    size: 1,
    sha: path,
  }));
  const data = { getLedgerDirContent: files };
  const screen = filesScreen({
    ledger: () => "alice/books",
    modules: {
      ...(editorLockModules as Record<string, Record<string, unknown>>),
      "react-native": {
        Alert: {
          alert: (_title: string, _message: string, buttons: any[]) =>
            (alert = buttons),
        },
        StyleSheet: { create: (styles: unknown) => styles },
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "@/common/apollo/invalidate-ledger": {
        invalidateLedgerData: () => new Promise(() => undefined),
      },
      "@/common/ledger-conflict": { isConflictFailure },
      "@/generated-graphql/graphql": {
        useGetLedgerDirContentQuery: () => ({ data, loading: false }),
        useCreateLedgerFileMutation: () => [async () => ({})],
        useDeleteLedgerFileMutation: () => [
          async () => {
            if (refuse) throw refuse;
            return {};
          },
        ],
      },
    },
  });
  /** The first file's row as the list draws it. */
  const row = () => {
    const { renderItem } = find(screen.render().tree, "FlatList")!.props;
    return renderItem({ item: files[0], index: 0 }).children[0].props;
  };
  return {
    messages: screen.messages,
    deleting: () => row().deleting,
    remove: async () => {
      row().onDelete();
      alert[alert.length - 1].onPress();
      await pass(0);
    },
  };
}

describe("a file deleted, and the reads after it get no answer", () => {
  it("frees Delete at the limit", async () => {
    const files = openFiles();
    await files.remove();
    expect(files.messages()).toEqual(["ledgerDeleteFileSuccess"]);
    await pass(9_900);
    expect(files.deleting()).toBe(true);
    await pass(200);
    expect(files.deleting()).toBe(false);
  });

  it("says at the limit why a delete was refused", async () => {
    const files = openFiles(new Error("sha does not match [given: a]"));
    await files.remove();
    await pass(9_900);
    expect(files.messages()).toEqual([]);
    await pass(200);
    expect(files.messages()).toEqual(["ledgerDeleteFileChanged"]);
    expect(files.deleting()).toBe(false);
  });
});
