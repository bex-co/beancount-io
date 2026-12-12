import { NetworkStatus } from "@apollo/client";
import {
  createPageGate,
  forgetDepth,
  initialDepthState,
  planDepth,
  restoreSettled,
  restoreStarted,
} from "../loaded-depth";

/**
 * w21/526: a foreground refresh or a write re-runs a paged list's first page,
 * which dropped 60 rows back to 20 and left a stale "Couldn't load more".
 */
const { ready, refetch, fetchMore, error } = NetworkStatus;
const input = (count: number, total: number, networkStatus: NetworkStatus) => ({
  listKey: "L",
  count,
  total,
  networkStatus,
});

describe("planDepth", () => {
  it("remembers paged depth and asks for the rows a refetch dropped", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(20, 100, ready)).state;
    s = planDepth(s, input(40, 100, ready)).state;
    s = planDepth(s, input(60, 100, ready)).state;
    s = planDepth(s, input(60, 100, refetch)).state;
    const back = planDepth(s, input(20, 100, ready));
    expect(back.reloaded).toBe(true);
    expect(back.restoreLimit).toBe(40);
  });

  it("restores nothing while the refetch is in flight or a page loads", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 100, ready)).state;
    expect(planDepth(s, input(20, 100, refetch)).restoreLimit).toBe(null);
    expect(planDepth(s, input(20, 100, fetchMore)).restoreLimit).toBe(null);
  });

  it("does not repeat a restore that returned nothing", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 100, ready)).state;
    const first = planDepth(s, input(20, 100, ready));
    expect(first.restoreLimit).toBe(40);
    expect(planDepth(first.state, input(20, 100, ready)).restoreLimit).toBe(
      null,
    );
  });

  it("asks again after a fresh reload replaces the rows", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 100, ready)).state;
    // The first refresh drops to the first page; the restore is asked once.
    s = planDepth(s, input(60, 100, refetch)).state;
    const first = planDepth(s, input(20, 100, ready));
    expect(first.reloaded).toBe(true);
    expect(first.restoreLimit).toBe(40);
    // The restore lands: back at depth, nothing further to ask.
    s = planDepth(first.state, input(60, 100, ready)).state;
    // A second refresh drops to the first page again: ask again, since the
    // earlier attempt was for rows this reload replaced.
    s = planDepth(s, input(60, 100, refetch)).state;
    const second = planDepth(s, input(20, 100, ready));
    expect(second.reloaded).toBe(true);
    expect(second.restoreLimit).toBe(40);
  });

  it("clamps to the new total after a delete", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 60, ready)).state;
    const back = planDepth(s, input(20, 59, ready));
    expect(back.restoreLimit).toBe(39);
  });

  it("caps one restore and continues as rows arrive", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(300, 400, ready)).state;
    const a = planDepth(s, input(20, 400, ready));
    expect(a.restoreLimit).toBe(100);
    expect(planDepth(a.state, input(120, 400, ready)).restoreLimit).toBe(100);
  });

  it("starts clean for another list", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 100, ready)).state;
    const other = planDepth(s, { ...input(20, 100, ready), listKey: "M" });
    expect(other.restoreLimit).toBe(null);
  });

  it("a pull to refresh returns to the first page without restoring", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 100, ready)).state;
    s = forgetDepth(s);
    s = planDepth(s, input(60, 100, refetch)).state;
    const back = planDepth(s, input(20, 100, ready));
    expect(back.reloaded).toBe(true);
    expect(back.restoreLimit).toBe(null);
    expect(planDepth(back.state, input(20, 100, ready)).restoreLimit).toBe(
      null,
    );
  });

  it("a failed pull to refresh stops forgetting", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(60, 100, ready)).state;
    s = forgetDepth(s);
    s = planDepth(s, input(60, 100, refetch)).state;
    s = planDepth(s, input(60, 100, error)).state;
    expect(s.forgetting).toBe(false);
  });

  it("reports a reload even when the list was only one page", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(20, 20, ready)).state;
    s = planDepth(s, input(20, 20, refetch)).state;
    expect(planDepth(s, input(20, 20, ready)).reloaded).toBe(true);
  });
});

/**
 * w23-routine/375: for the round trip between the reload and the restore, the
 * list rendered the first page alone, and iOS clamped the reader's offset.
 */
describe("holding the reader's rows through a reload", () => {
  /** A 40-row list whose first page was just re-run and landed. */
  const reloadedAt40 = () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(20, 100, ready)).state;
    s = planDepth(s, input(40, 100, ready)).state;
    s = planDepth(s, input(40, 100, refetch)).state;
    expect(s.holding).toBe(false);
    return planDepth(s, input(20, 100, ready));
  };

  it("holds from the reload until the restore lands", () => {
    const back = reloadedAt40();
    expect(back.state.holding).toBe(true);
    let s = restoreStarted(back.state);
    s = planDepth(s, input(20, 100, fetchMore)).state;
    expect(s.holding).toBe(true);
    // Planned again with nothing new (another render) before it settles.
    s = planDepth(s, input(20, 100, ready)).state;
    expect(s.holding).toBe(true);
    s = planDepth(s, input(40, 100, ready)).state;
    expect(s.holding).toBe(false);
  });

  it("lets go when the restore settles short, so fresh rows replace the held", () => {
    let s = restoreStarted(reloadedAt40().state);
    s = planDepth(s, input(20, 100, fetchMore)).state;
    s = planDepth(s, input(20, 100, ready)).state;
    expect(s.holding).toBe(true);
    s = restoreSettled(s, "L");
    s = planDepth(s, input(20, 100, ready)).state;
    expect(s.holding).toBe(false);
  });

  it("keeps holding across a deep list's chunked restores", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(250, 400, ready)).state;
    s = planDepth(s, input(250, 400, refetch)).state;
    const back = planDepth(s, input(20, 400, ready));
    expect(back.restoreLimit).toBe(100);
    s = restoreStarted(back.state);
    s = planDepth(s, input(20, 400, fetchMore)).state;
    const next = planDepth(s, input(120, 400, ready));
    expect(next.restoreLimit).toBe(100);
    expect(next.state.holding).toBe(true);
    s = restoreSettled(restoreStarted(next.state), "L");
    expect(planDepth(s, input(120, 400, fetchMore)).state.holding).toBe(true);
  });

  it("holds nothing when the reload already covers the depth", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(40, 100, ready)).state;
    s = planDepth(s, input(40, 100, refetch)).state;
    // Fewer rows exist now than the reader had: the reload is all of them.
    expect(planDepth(s, input(12, 12, ready)).state.holding).toBe(false);
  });

  it("holds nothing for a pull to refresh, which returns to page one", () => {
    let s = initialDepthState("L");
    s = planDepth(s, input(40, 100, ready)).state;
    s = forgetDepth(s);
    s = planDepth(s, input(40, 100, refetch)).state;
    expect(planDepth(s, input(20, 100, ready)).state.holding).toBe(false);
  });

  it("a pull to refresh during a hold lets go", () => {
    const s = forgetDepth(restoreStarted(reloadedAt40().state));
    expect(s.holding).toBe(false);
    expect(planDepth(s, input(20, 100, refetch)).state.holding).toBe(false);
  });

  it("another list starts without a hold", () => {
    const s = restoreStarted(reloadedAt40().state);
    const other = planDepth(s, { ...input(20, 100, ready), listKey: "M" });
    expect(other.state.holding).toBe(false);
    // A restore of the old list settling later leaves the new one alone.
    expect(restoreSettled(other.state, "L").pending).toBe(0);
  });
});

/**
 * w23-routine/376: a page still on its way when page one was read again was
 * merged into the new list, and a second page for the same rows could start
 * beside it.
 */
describe("createPageGate", () => {
  const rows = (count: number) => Array.from({ length: count }, (_, i) => i);
  /** A gate for list L, rendered once at 40 rows with page three asked for. */
  const askedForPageThree = () => {
    const gate = createPageGate("L");
    gate.observe("L", ready);
    const page = gate.start(40)!;
    gate.observe("L", fetchMore);
    return { gate, page };
  };

  it("asks for one page at a time", () => {
    const { gate, page } = askedForPageThree();
    expect(gate.start(40)).toBe(null);
    // The pending page settles: the next one may start.
    gate.observe("L", ready);
    page.end();
    expect(gate.start(60) === null).toBe(false);
  });

  it("merges a page only after the rows it was asked after", () => {
    const { page } = askedForPageThree();
    expect(page.fits(rows(40))).toBe(true);
    expect(page.fits(rows(20))).toBe(false);
    expect(page.fits(rows(60))).toBe(false);
    expect(page.fits(null)).toBe(false);
  });

  it("drops a page asked for before page one was read again", () => {
    for (const reread of [refetch, NetworkStatus.loading, NetworkStatus.poll]) {
      const { gate, page } = askedForPageThree();
      gate.observe("L", reread);
      gate.observe("L", ready);
      // The restore brought the list back to 40 rows before it landed.
      expect(page.fits(rows(40))).toBe(false);
      // Nor does it hold up a page asked for the new rows.
      const next = gate.start(20);
      expect(next === null).toBe(false);
      expect(next!.fits(rows(20))).toBe(true);
      // Settling late, the old page leaves the new one pending.
      page.end();
      expect(gate.start(20)).toBe(null);
    }
  });

  it("keeps a page through its own fetchMore status and other renders", () => {
    const { gate, page } = askedForPageThree();
    gate.observe("L", fetchMore);
    gate.observe("L", ready);
    expect(page.fits(rows(40))).toBe(true);
  });

  it("drops a page asked for another list", () => {
    const { gate, page } = askedForPageThree();
    gate.observe("M", ready);
    expect(page.fits(rows(40))).toBe(false);
    expect(gate.start(0) === null).toBe(false);
  });
});
