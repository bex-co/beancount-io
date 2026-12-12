import fs from "fs";
import path from "path";

// w21/964: a page requested for one list landed on another (the conversion
// changed while it was in flight), merging its rows and its "last page" state
// into the new list. w23-routine/376: so did one requested before page one was
// read again. The gate's own cases are in common/__tests__/loaded-depth.test.ts.
describe("account detail's load-more page", () => {
  const source = fs
    .readFileSync(
      path.join(__dirname, "..", "account-detail-screen.tsx"),
      "utf8",
    )
    .replace(/\s+/g, "");

  it("is dropped, before any merge or state, when it no longer fits the list", () => {
    expect(source.includes("constrequest=pages.start(items.length);")).toBe(
      true,
    );
    const update = source.indexOf("updateQuery:(prev,{fetchMoreResult})=>{");
    const guard = source.indexOf(
      "if(!request.fits(prev?.getLedgerAccountJournal?.items)){returnprev;}",
      update,
    );
    const merge = source.indexOf("mergeAccountJournalItems(", update);
    const state = source.indexOf("setLastJournalPage(page);", update);
    expect(update > -1 && guard > update).toBe(true);
    expect(guard < merge && guard < state).toBe(true);
  });

  it("gates pages on the same key the failure state uses", () => {
    expect(
      source.includes(
        "constlistKey=`${ledgerId}|${account}|${journalConversion}`;",
      ),
    ).toBe(true);
    expect(
      source.includes("constpages=usePageGate(listKey,networkStatus);"),
    ).toBe(true);
  });
});
