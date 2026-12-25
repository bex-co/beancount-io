/**
 * w23-routine/518: a pull on a merchant's page read its header and journal
 * again, but neither the series behind "Monthly" nor the rollup its spellings
 * come from. After a change made elsewhere it kept "Monthly" on a merchant
 * with one payment left, and dropped an entry whose payee was recased.
 */
import fs from "fs";
import path from "path";
import { refreshOnForeground } from "../../../common/apollo/refresh-on-foreground";
import {
  mountMerchantDetail,
  wait,
  type Entry,
  type Read,
} from "./fixtures/merchant-detail";

const entry = (
  date: string,
  payee: string,
  narration: string,
  amount: number,
): Entry => ({ date, payee, narration, amount });
const EVERY_READ: Read[] = [
  "journal",
  "meta",
  "money",
  "rollup",
  "series",
  "totals",
  "weights",
];

const dinner = (payee: string) => entry("2026-12-14", payee, "dinner", 3);
const lunch = (payee: string) => entry("2026-12-12", payee, "lunch", 18);

/** Pulls, and lets the reads named in `last` answer only after all others. */
async function pullAfter(
  screen: Awaited<ReturnType<typeof mountMerchantDetail>>,
  change: Entry[],
  last: Read[] = [],
) {
  screen.change(change);
  screen.forget();
  const releases = last.map((read) => screen.hold(read));
  const pull = screen.pull();
  await wait(40);
  for (const release of releases) {
    // The spinner is up until the last of them.
    expect(screen.view().refreshing).toBe(true);
    release();
    await wait(40);
  }
  await pull;
  await wait(40);
}

describe("a pull on a merchant changed elsewhere", () => {
  it("drops Monthly with the payments it came from, for two more reads", async () => {
    const gym = (payee: string, month: string) =>
      entry(`2026-${month}-05`, payee, `gym ${month}`, 30);
    const screen = await mountMerchantDetail(
      "Gym",
      ["12", "11", "10", "09"].map((month) => gym("Gym", month)),
    );
    expect(screen.view().header).toBe(
      "Gym · x4 · merchantsCadenceMonthly · -120 USD · 2026-09-05..2026-12-05",
    );
    expect(screen.view().recurring).toBe(true);
    await pullAfter(screen, [
      gym("Gym", "12"),
      ...["11", "10", "09"].map((month) => gym("Other", month)),
    ]);
    expect(screen.view()).toEqual({
      skeleton: false,
      header: "Gym · x1 · -30 USD · 2026-12-05..2026-12-05",
      recurring: false,
      rows: ["gym 12"],
      refreshing: false,
      stale: false,
    });
    expect([...screen.sent].sort()).toEqual(EVERY_READ);
  });

  // The spellings and the reads they name can answer in any order.
  const orders: Read[][] = [
    [],
    ["rollup"],
    ["journal"],
    ["meta", "totals"],
    ["rollup", "journal"],
    ["series"],
  ];
  const recased: Record<string, Entry[]> = {
    one: [dinner("CAFE"), lunch("Cafe")],
    all: [dinner("CAFE"), lunch("CAFE")],
  };
  for (const [which, after] of Object.entries(recased)) {
    for (const last of orders) {
      it(`keeps the figures while it reads and ends once: ${which} recased, ${last.join(" then ") || "nothing"} last`, async () => {
        const screen = await mountMerchantDetail("Cafe", [
          dinner("Cafe"),
          lunch("Cafe"),
        ]);
        const before = screen.view();
        expect(before.header).toBe(
          "Cafe · x2 · -21 USD · 2026-12-12..2026-12-14",
        );
        await pullAfter(screen, after, last);
        // The same two entries: only the spinner comes and goes, with no
        // lower count, no shorter list and no skeleton in between.
        expect(screen.drawn).toEqual([
          before,
          { ...before, refreshing: true },
          before,
        ]);
        // Read again only by the spellings that changed.
        expect([...new Set(screen.sent)].sort()).toEqual(EVERY_READ);
        expect(screen.sent.length <= 12).toBe(true);
      });
    }
  }

  it("counts an entry added in another spelling once the reads by it are in", async () => {
    const screen = await mountMerchantDetail("Cafe", [lunch("Cafe")]);
    const before = screen.view();
    await pullAfter(screen, [dinner("CAFE"), lunch("Cafe")], ["rollup"]);
    expect(screen.drawn.length).toBe(3);
    expect(screen.drawn[1]).toEqual({ ...before, refreshing: true });
    expect(screen.view().header).toBe(
      "Cafe · x2 · -21 USD · 2026-12-12..2026-12-14",
    );
    expect(screen.view().rows).toEqual(["dinner", "lunch"]);
  });

  it("asks for no further page by the spellings it is replacing", async () => {
    const coffees = (payee: (i: number) => string) =>
      Array.from({ length: 30 }, (_, i) =>
        entry("2026-12-12", payee(i), `coffee ${i}`, 1),
      );
    const screen = await mountMerchantDetail(
      "Cafe",
      coffees(() => "Cafe"),
    );
    await pullAfter(
      screen,
      coffees((i) => (i % 3 ? "Cafe" : "CAFE")),
      ["rollup"],
    );
    expect(screen.view().rows.length).toBe(20);
    expect(screen.sent.includes("journal@20")).toBe(false);
  });

  it("keeps every other answer when one is lost, and waits for them all", async () => {
    for (const lost of EVERY_READ) {
      const screen = await mountMerchantDetail("Cafe", [lunch("Cafe")]);
      const after = [dinner("Cafe"), lunch("Cafe")];
      const release = screen.hold(lost === "meta" ? "money" : "meta");
      screen.lose(lost);
      screen.change(after);
      screen.forget();
      const pull = screen.pull();
      await wait(40);
      expect(screen.view().refreshing).toBe(true);
      release();
      await pull;
      await wait(40);
      const { refreshing, stale, rows, header } = screen.view();
      expect([lost, refreshing, stale]).toEqual([lost, false, true]);
      expect(rows.length).toBe(lost === "journal" ? 1 : 2);
      expect(header.includes(lost === "meta" ? "x1" : "x2")).toBe(true);
      // The next pull, with the network back, ends the banner.
      screen.lose();
      await screen.pull();
      await wait(40);
      expect(screen.view().stale).toBe(false);
      expect(screen.view().rows.length).toBe(2);
    }
  });

  it("keeps the old figures under the banner when a read by the new spellings is lost", async () => {
    const screen = await mountMerchantDetail("Cafe", [lunch("Cafe")]);
    screen.lose("meta");
    await pullAfter(screen, [dinner("CAFE"), lunch("Cafe")]);
    expect(screen.view()).toEqual({
      skeleton: false,
      header: "Cafe · x1 · -21 USD · 2026-12-12..2026-12-12",
      recurring: false,
      rows: ["dinner", "lunch"],
      refreshing: false,
      stale: true,
    });
  });

  it("spins for a pull only, not for spellings a return to the app brings", async () => {
    const screen = await mountMerchantDetail("Cafe", [
      dinner("Cafe"),
      lunch("Cafe"),
    ]);
    await pullAfter(screen, [dinner("Cafe"), lunch("Cafe")]);
    screen.change([dinner("CAFE"), lunch("CAFE")]);
    screen.forget();
    await refreshOnForeground(screen.client, () => undefined);
    await wait(40);
    expect(screen.drawn.some((view) => view.refreshing)).toBe(false);
    expect(screen.drawn.some((view) => view.skeleton)).toBe(false);
    expect(screen.view().rows).toEqual(["dinner", "lunch"]);
  });

  it("holds nothing over to another merchant or ledger", () => {
    const screen = fs
      .readFileSync(
        path.join(__dirname, "..", "merchant-detail-screen.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(screen.includes("key={`${selectedLedgerId}:${payee}`}")).toBe(true);
  });
});
