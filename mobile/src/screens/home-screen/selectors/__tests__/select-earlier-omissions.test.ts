import {
  carryBalanceToToday,
  pointsToMonthlySeries,
  type DateBalancePoint,
  type TimeRange,
} from "../../../../common/series-util";
import { en } from "../../../../translations/en";
import { selectEarlierOmissions } from "../select-earlier-omissions";

// w31-routine/788: 9,000 EUR and 500 USD, exchanged in April, drew 500, 500,
// 500, 10,400 on a card that no longer said a word about euros.
const t = (key: string, params?: Record<string, unknown>) =>
  Object.entries(params ?? {}).reduce(
    (text, [name, value]) => text.split(`{{${name}}}`).join(String(value)),
    (en as unknown as Record<string, string>)[key] ?? key,
  );
const held = { USD: "500.00", EUR: "9000.00" };
const exchanged: DateBalancePoint[] = [
  { date: "2026-01-31", balance: held },
  { date: "2026-02-28", balance: held },
  { date: "2026-03-31", balance: held },
  { date: "2026-04-30", balance: { USD: "10400.00" } },
  { date: "2026-05-31", balance: { USD: "10400.00" } },
];

/** The card's call, with the series Home derives from the same points. */
const omissions = (
  points: DateBalancePoint[] | undefined,
  {
    range = "6M",
    today = "2026-05-20",
    locale = "en",
  }: { range?: TimeRange; today?: string; locale?: string } = {},
) =>
  selectEarlierOmissions({
    points,
    series: carryBalanceToToday(pointsToMonthlySeries("USD", points), today),
    range,
    currency: "USD",
    t,
    locale,
  });
/** Without the marks that keep an amount whole and left to right. */
const plain = (text: string | undefined) =>
  text?.replace(/[\u2066-\u2069\u2060]/g, "").replace(/\u00a0/g, " ");
const label = (month: string) => `${t(month)} 2026`;
const EUROS = "Not in total: 9,000.00 EUR";

describe("what earlier months leave out of a Home curve", () => {
  it("names the euros at the months that held them, and the latest at rest", () => {
    const found = omissions(exchanged);
    expect(plain(found?.rest)).toBe(`${label("03")} · ${EUROS}`);
    expect(found?.points.map(plain)).toEqual([
      EUROS,
      EUROS,
      EUROS,
      undefined,
      undefined,
    ]);
  });

  it("names shares no price or cost values, at the month before their sale", () => {
    const found = omissions([
      { date: "2026-04-30", balance: { USD: "8000", VT: "20" } },
      { date: "2026-05-31", balance: { USD: "10200" } },
    ]);
    expect(plain(found?.rest)).toBe(`${label("04")} · Not in total: 20 VT`);
  });

  it("counts the opening balance the change is measured from, and no month before it", () => {
    // 1M in April draws March and April, and measures from March's close.
    const april = exchanged.slice(0, 4);
    expect(
      plain(omissions(april, { range: "1M", today: "2026-04-30" })?.rest),
    ).toBe(`${label("03")} · ${EUROS}`);
    // 1M in May measures from April's close, which is complete.
    expect(omissions(exchanged, { range: "1M" })).toBe(undefined);
    // 3M in June draws April to June, and measures from March's close.
    const june = omissions(exchanged, { range: "3M", today: "2026-06-10" });
    expect(plain(june?.rest)).toBe(`${label("03")} · ${EUROS}`);
    expect(june?.points).toEqual([undefined, undefined, undefined]);
    expect(omissions(exchanged, { range: "3M", today: "2026-07-10" })).toBe(
      undefined,
    );
  });

  it("reads a dormant month as the month before it, as the curve does", () => {
    const found = omissions([exchanged[0], exchanged[4]]);
    expect(plain(found?.rest)).toBe(`${label("01")} · ${EUROS}`);
    const quiet = omissions([exchanged[0]], { today: "2026-03-10" });
    expect(quiet).toBe(undefined);
  });

  it("leaves it to the status line while the latest total leaves it out too", () => {
    expect(omissions(exchanged.slice(0, 3), { today: "2026-03-31" })).toBe(
      undefined,
    );
    // Vacation hours change every month and are never in the total.
    expect(
      omissions([
        { date: "2026-04-30", balance: { USD: "500", VACHR: "12" } },
        { date: "2026-05-31", balance: { USD: "500", VACHR: "13" } },
      ]),
    ).toBe(undefined);
  });

  it("says nothing of a curve that is complete, empty or not loaded", () => {
    expect(omissions(exchanged.slice(3))).toBe(undefined);
    expect(
      omissions([
        { date: "2026-04-30", balance: { USD: "500", EUR: "0.00" } },
        { date: "2026-05-31", balance: { USD: "900" } },
      ]),
    ).toBe(undefined);
    expect(omissions([])).toBe(undefined);
    expect(omissions(undefined)).toBe(undefined);
  });

  it("joins the month as Persian joins a line's parts", () => {
    const rest = omissions(exchanged, { locale: "fa" })?.rest;
    expect(rest?.includes("، Not in total")).toBe(true);
    expect(rest?.includes("·")).toBe(false);
  });
});
