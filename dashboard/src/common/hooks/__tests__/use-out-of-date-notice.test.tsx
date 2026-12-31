import { act, render } from "@testing-library/react";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  useLedgerChanged,
  useOutOfDateNotice,
  useShownFigures,
} from "../use-out-of-date-notice";
import { useRefreshFailedToast } from "../use-refresh-failed-toast";

/**
 * w31-routine/735. The three cases on real pages, with their files, are in
 * `ledger-layout/__tests__/out-of-date-exports.test.tsx`.
 */

let notice: () => string | undefined;
function File() {
  notice = useOutOfDateNotice();
  return null;
}
function Header({ outOfDate }: { outOfDate: boolean }) {
  useLedgerChanged(outOfDate);
  return null;
}
interface Read {
  failed?: boolean;
  reading?: boolean;
}
function View({ failed = false, reading = false }: Read) {
  useShownFigures({ failed, reading });
  return null;
}
/** A read around the page, as the sidebar's, that has no answer yet. */
function Sidebar({ reading }: { reading: boolean }) {
  useRefreshFailedToast(undefined, () => {}, { stay: false, reading });
  return null;
}
const page = (outOfDate: boolean, views: Record<string, Read>) => (
  <>
    <File />
    <Header outOfDate={outOfDate} />
    {Object.entries(views).map(([name, read]) => (
      <View key={name} {...read} />
    ))}
  </>
);
const nextTask = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 5)));

describe("a file and a printout", () => {
  const isOld = () => {
    const marked = document.documentElement.hasAttribute("data-refresh-failed");
    expect(Boolean(notice())).toBe(marked);
    return marked;
  };

  it("say nothing while figures are read that were not old", () => {
    const { rerender } = render(page(false, { rows: {} }));
    rerender(page(false, { rows: { reading: true } }));
    expect(isOld()).toBe(false);
  });

  it("say it until each view has been read again", () => {
    const { rerender } = render(
      page(false, { rows: { failed: true }, prices: { failed: true } }),
    );
    expect(isOld()).toBe(true);
    rerender(page(false, { rows: {}, prices: { reading: true } }));
    expect(isOld()).toBe(true);
    rerender(page(false, { rows: {}, prices: {} }));
    expect(isOld()).toBe(false);
  });

  it("say nothing of the view before when the next one is still read", () => {
    const { rerender } = render(page(false, { rows: { failed: true } }));
    rerender(page(false, { prices: { reading: true } }));
    expect(isOld()).toBe(false);
  });

  it("say it from Out of date until what the Refresh reads has arrived", async () => {
    const { rerender } = render(page(true, { rows: {}, text: {} }));
    expect(isOld()).toBe(true);
    // The button goes first, then the reads start.
    rerender(page(false, { rows: {}, text: {} }));
    expect(isOld()).toBe(true);
    rerender(page(false, { rows: { reading: true }, text: {} }));
    await nextTask();
    expect(isOld()).toBe(true);
    rerender(page(false, { rows: {}, text: {} }));
    expect(isOld()).toBe(false);
  });

  it("say nothing once the page was read, also while the sidebar still is", async () => {
    const whole = (outOfDate: boolean, rows: Read, reading: boolean) => (
      <>
        {page(outOfDate, { rows })}
        <Sidebar reading={reading} />
      </>
    );
    const { rerender } = render(whole(true, {}, false));
    rerender(whole(false, { reading: true }, true));
    await nextTask();
    expect(isOld()).toBe(true);
    rerender(whole(false, {}, true));
    expect(isOld()).toBe(false);
  });

  it("say nothing after a Refresh that had nothing to read", async () => {
    const { rerender } = render(page(true, { text: {} }));
    rerender(page(false, { text: {} }));
    await nextTask();
    expect(isOld()).toBe(false);
  });
});

/** Makers of files that do not ask themselves: who asks for them, or why no
 * notice is needed. */
const FILES: Record<string, string> = {
  // `StatementExportMenu` asks for both statement files.
  "features/reports/export/csv.ts":
    "features/reports/export/statement-export-menu.tsx",
  "features/reports/export/markdown.ts":
    "features/reports/export/statement-export-menu.tsx",
  // Reads the ledger for the file, each time.
  "features/journal/components/export-journal-button.tsx": "",
  // `QueryResultExport` asks for each answer's file.
  "features/bql/lib/export-utils.ts":
    "features/bql/components/query-result-export.tsx",
  // Files of the ledger, as they are.
  "features/ledger-editor/shared/lib/utils.ts": "",
  "features/ledger-editor/file-editor/components/non-text-file-views.tsx": "",
  // Shows what the reader attached.
  "features/ai-agent/pages/agent/attachment.ts": "",
};
/** These pages print no notice. */
const OUTSIDE_THE_LEDGER = [
  "features/ledger-list/",
  "features/user-profile/",
  "features/user-settings/",
];

const SRC = join(__dirname, "../../..");
function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory())
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}
const sources = new Map(
  sourceFiles(SRC).map((path) => [
    relative(SRC, path),
    readFileSync(path, "utf8"),
  ]),
);
const callers = (call: RegExp) =>
  [...sources].filter(([, source]) => call.test(source)).map(([path]) => path);
const asks = (path: string) =>
  sources.get(path)?.includes("useOutOfDateNotice()");

describe("a new", () => {
  it("file with figures asks for the notice, or is listed here", () => {
    const makers = callers(
      /\bdownload(CSV|SecureCSV|Text|Blob)\(|\bcreateObjectURL\(/,
    ).filter((path) => !path.startsWith("common/lib/"));
    expect(makers).toEqual(expect.arrayContaining(Object.keys(FILES)));
    expect(makers.filter((path) => !asks(path) && !(path in FILES))).toEqual(
      [],
    );
    for (const opener of Object.values(FILES).filter(Boolean))
      expect(asks(opener), opener).toBe(true);
  });

  it("view of the ledger that raises the toast says when it reads again", () => {
    const silent = callers(/\buseRefreshFailedToast\(/)
      .filter((path) => path !== "common/hooks/use-refresh-failed-toast.ts")
      .filter((path) => !/\breading: |stay: false/.test(sources.get(path)!))
      .filter((path) => !OUTSIDE_THE_LEDGER.some((at) => path.startsWith(at)));
    expect(silent).toEqual([]);
  });
});
