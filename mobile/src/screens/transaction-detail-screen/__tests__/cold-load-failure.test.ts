import fs from "fs";
import path from "path";

// w21/296: a transaction opened cold from a link showed every load failure as
// "No entry context data available", with no Retry. The screen runs hooks this
// runner cannot execute, so the wiring is checked on its source.
describe("a transaction detail opened without a stashed entry", () => {
  const source = fs
    .readFileSync(
      path.join(__dirname, "..", "transaction-detail-screen.tsx"),
      "utf8",
    )
    .replace(/\s+/g, "");
  const branch = source.slice(source.indexOf("if(!entry){"));

  it("shows a failed load with Retry, not the empty text", () => {
    const failure = branch.indexOf("error?(");
    const empty = branch.indexOf('t("journalNoData")');
    expect(failure === -1 || empty === -1).toBe(false);
    expect(failure < empty).toBe(true);
    // Flush in the inset state container; Try again re-reads the context and
    // stays busy until that read settles (w23-routine/355).
    expect(
      branch
        .slice(failure, empty)
        .includes("<CardLoadFailureflushonRetry={retryContext}/>"),
    ).toBe(true);
    expect(
      source.includes(
        "constretryContext=useCallback(()=>refetchContext().catch(()=>undefined),[refetchContext],);",
      ),
    ).toBe(true);
  });

  it("hands Entry Context the same read and retry, the one Edit and Delete hang on", () => {
    // Entry Context reads nothing of its own (w23-routine/355): its Try again
    // re-reads the context whose checksum brings the pencil back.
    expect(
      source.includes(
        "<EntryContextcontextData={data?.getLedgerEntryContext}contextLoading={loading&&!data}contextError={error}onRetryContext={retryContext}/>",
      ),
    ).toBe(true);
    expect(
      source.includes("constreadSha=data?.getLedgerEntryContext?.sha256sum;"),
    ).toBe(true);
  });

  it("still shows the removed state for a NOT_FOUND, before this branch", () => {
    expect(
      source.indexOf("if(showRemoved){") < source.indexOf("if(!entry){"),
    ).toBe(true);
    expect(
      source.includes(
        "gone:entryGone}=selectEntrySource({entry,sourced,notFound:isEntryGone(error),});",
      ),
    ).toBe(true);
  });
});
