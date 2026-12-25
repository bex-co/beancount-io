/**
 * w23-routine/376 on Merchant detail, which pages like Transactions: a page
 * still on its way when page one was read again (a pull, a return to the app)
 * was merged into the new list, so rows went missing and others repeated.
 *
 * Drives the real screen's own `onEndReached` and pull to refresh.
 */
import { refreshOnForeground } from "../../../common/apollo/refresh-on-foreground";
import {
  mountMerchantDetail,
  wait,
  type Entry,
} from "./fixtures/merchant-detail";

const PAGE = 20;

async function mountScrolled(count: number) {
  const entries: Entry[] = Array.from({ length: count }, (_, i) => ({
    date: "2026-12-12",
    payee: "CITY BUS",
    narration: `item ${String(count - i).padStart(2, "0")}`,
    amount: 1,
  }));
  const screen = await mountMerchantDetail("CITY BUS", entries);
  // The reader scrolls to the second page.
  await screen.endReached();
  expect(screen.view().rows.length).toBe(2 * PAGE);
  return { ...screen, all: entries.map((row) => row.narration) };
}

describe("merchant detail when page one is read again while page three loads", () => {
  async function pageThreeOnItsWay(
    screen: Awaited<ReturnType<typeof mountScrolled>>,
  ) {
    const release = screen.hold(`journal@${2 * PAGE}`);
    void screen.endReached();
    await wait(30);
    return release;
  }

  it("lists every transaction once, in order, after a pull", async () => {
    const screen = await mountScrolled(72);
    const release = await pageThreeOnItsWay(screen);
    await screen.pull();
    await wait(40);
    expect(screen.view().rows).toEqual(screen.all.slice(0, PAGE));
    release();
    await wait(60);
    // Asked after the rows the pull replaced: not appended after a gap.
    expect(screen.view().rows).toEqual(screen.all.slice(0, PAGE));
    for (let i = 0; i < 6; i += 1) await screen.endReached();
    expect(screen.view().rows).toEqual(screen.all);
  });

  it("lists every transaction once, in order, after a return to the app", async () => {
    const screen = await mountScrolled(72);
    const release = await pageThreeOnItsWay(screen);
    await refreshOnForeground(screen.client, () => undefined);
    await wait(60);
    // Still at its end, the list asks for page three again and shares the
    // request on its way.
    void screen.endReached();
    await wait(30);
    release();
    await wait(60);
    expect(screen.view().rows).toEqual(screen.all.slice(0, 3 * PAGE));
    for (let i = 0; i < 6; i += 1) await screen.endReached();
    expect(screen.view().rows).toEqual(screen.all);
  });
});
