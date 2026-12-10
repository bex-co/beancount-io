import fs from "fs";
import path from "path";
import {
  createRevisionCheck,
  isEntryGone,
  showRemovedState,
} from "../select-entry-gone";

// A transaction removed elsewhere still opened from the list's cached copy,
// with Share and Copy link live and "Error: Ledger resource not found" buried
// in the Entry Context card (w21/013).
const graphQLError = (code: string) =>
  Object.assign(new Error("Ledger resource not found"), {
    graphQLErrors: [
      { message: "Ledger resource not found", extensions: { code } },
    ],
  });

describe("isEntryGone", () => {
  it("treats a NOT_FOUND entry context as an entry that no longer exists", () => {
    expect(isEntryGone(graphQLError("NOT_FOUND"))).toBe(true);
  });

  it("keeps a network or server failure a retryable error", () => {
    expect(isEntryGone(new Error("Network request failed"))).toBe(false);
    expect(isEntryGone(graphQLError("SERVICE_UNAVAILABLE"))).toBe(false);
    expect(isEntryGone(graphQLError("INTERNAL_SERVER_ERROR"))).toBe(false);
    expect(isEntryGone(undefined)).toBe(false);
  });
});

describe("Transaction detail for a removed entry", () => {
  const source = fs.readFileSync(
    path.join(__dirname, "..", "..", "transaction-detail-screen.tsx"),
    "utf8",
  );

  it("replaces the body, clearing the link actions, and refreshes the lists", () => {
    // A reserved-flag entry whose source was never found is not removed
    // (w21/745); see `selectEntrySource`.
    expect(source.includes("gone: entryGone } = selectEntrySource({")).toBe(
      true,
    );
    expect(source.includes("notFound: isEntryGone(error),")).toBe(true);
    expect(
      source.includes(
        'if (entryGone) void invalidateLedgerData(client, "entries");',
      ),
    ).toBe(true);
    // RouteLedgerUnavailable clears headerRight (route-ledger-unavailable.test).
    expect(source.includes('message={t("transactionDetailRemoved")}')).toBe(
      true,
    );
    // Decided before the cached entry renders.
    expect(
      source.indexOf("if (showRemoved) {") < source.indexOf("if (!entry) {"),
    ).toBe(true);
  });
});

// w21/094: a detail lower in the stack kept showing an entry deleted above it.
describe("rechecking a detail screen on return", () => {
  it("rechecks only after the ledger was written, and once per write", () => {
    let revision = 3;
    const changed = createRevisionCheck(() => revision);
    // First focus right after the load: no extra request.
    expect(changed()).toBe(false);
    revision += 1; // a delete on the screen above
    expect(changed()).toBe(true);
    expect(changed()).toBe(false);
  });

  it("is what the detail screen refetches its entry context by", () => {
    const source = fs.readFileSync(
      path.join(__dirname, "..", "..", "transaction-detail-screen.tsx"),
      "utf8",
    );
    expect(
      source.includes("createRevisionCheck(() => ledgerRevisionVar())"),
    ).toBe(true);
    expect(source.includes("if (ledgerChangedSinceCheck()) {")).toBe(true);
    expect(
      source.includes("void refetchContext().catch(() => undefined);"),
    ).toBe(true);
  });
});

// w21/527: a Back that lands before the invalidation settles saw no change, and
// the bump that followed was never read.
describe("rechecking when the revision moves after focus", () => {
  it("sees a bump that arrives while the screen is already focused", () => {
    let revision = 0;
    const check = createRevisionCheck(() => revision);
    // Focus arrives while the refetches are still running.
    expect(check()).toBe(false);
    // The invalidation settles; the screen re-runs its check on the new value.
    revision += 1;
    expect(check()).toBe(true);
    expect(check()).toBe(false);
  });

  it("is re-run by the screen whenever the revision changes", () => {
    const screen = require("fs")
      .readFileSync(
        require("path").join(
          __dirname,
          "..",
          "..",
          "transaction-detail-screen.tsx",
        ),
        "utf8",
      )
      .replace(/\s+/g, "") as string;
    expect(
      screen.includes("constledgerRevision=useReactiveVar(ledgerRevisionVar);"),
    ).toBe(true);
    expect(
      screen.includes(
        "[entryHash,ledgerChangedSinceCheck,refetchContext,ledgerRevision]",
      ),
    ).toBe(true);
  });
});

// w23-routine/340: Transactions → entry → its account → the same entry →
// Delete (or Edit) → Back → Back closed the app. The detail beneath rechecked
// on focus, and the removed state's swap dropped Edit and ⋯ from its header
// while the pop laid that header out.
describe("a detail screen revealed after its entry was removed above it", () => {
  const read = (file: string) =>
    fs
      .readFileSync(path.join(__dirname, "..", "..", file), "utf8")
      .replace(/\s+/g, "");
  const screen = read("transaction-detail-screen.tsx");

  it("rechecks while still covered, not when Back focuses it", () => {
    expect(screen.includes("useFocusEffect")).toBe(false);
    const recheck = screen.indexOf(
      "useEffect(()=>{if(!entryHash)return;if(ledgerChangedSinceCheck()){voidrefetchContext().catch(()=>undefined);}",
    );
    expect(recheck > -1).toBe(true);
    const deps =
      "},[entryHash,ledgerChangedSinceCheck,refetchContext,ledgerRevision]);";
    expect(screen.indexOf(deps, recheck) > recheck).toBe(true);
  });

  it("swaps in the removed state at once when nothing is appearing", () => {
    const covered = { shown: false, appearing: false, hasBody: true };
    expect(showRemovedState(true, covered)).toBe(true);
    expect(showRemovedState(false, covered)).toBe(false);
  });

  it("holds the first swap while a pop or push is still bringing the screen on", () => {
    // The recheck answered during the reveal: the entry and its header stay.
    expect(
      showRemovedState(true, { shown: false, appearing: true, hasBody: true }),
    ).toBe(false);
    // The reveal has ended.
    expect(
      showRemovedState(true, { shown: false, appearing: false, hasBody: true }),
    ).toBe(true);
  });

  it("keeps a removed state already shown through the next reveal", () => {
    // Settled while covered: Back must not bring Edit and ⋯ back for the pop.
    expect(
      showRemovedState(true, { shown: true, appearing: true, hasBody: true }),
    ).toBe(true);
    // An entry that answers again (an Edit's new ID) clears it.
    expect(
      showRemovedState(false, { shown: true, appearing: false, hasBody: true }),
    ).toBe(false);
  });

  it("does not wait when no entry body, and so no header action, was shown", () => {
    expect(
      showRemovedState(true, { shown: false, appearing: true, hasBody: false }),
    ).toBe(true);
  });

  it("is what decides the screen's removed branch", () => {
    expect(
      screen.includes(
        "constshowRemoved=useRemovedState(entryGone||entryReplaced,entry!==null,);",
      ),
    ).toBe(true);
    // One removed branch, and neither flag returns early on its own.
    expect(screen.includes("if(showRemoved){")).toBe(true);
    expect(screen.includes("if(entryGone){")).toBe(false);
    expect(screen.includes("if(entryReplaced){")).toBe(false);
    const hook = read("use-removed-state.ts");
    expect(
      hook.includes(
        "constshow=showRemovedState(removed,{shown,appearing,hasBody});useEffect(()=>{setShown(show);},[show]);returnshow;",
      ),
    ).toBe(true);
  });

  it("counts a screen as appearing from its appearing transition's start to any end", () => {
    const hook = read("use-removed-state.ts");
    expect(
      hook.includes(
        'navigation.addListener("transitionStart",(e)=>setAppearing(!e.data.closing),)',
      ),
    ).toBe(true);
    expect(
      hook.includes(
        'navigation.addListener("transitionEnd",()=>setAppearing(false),)',
      ),
    ).toBe(true);
  });
});
