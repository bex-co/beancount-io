import type { BlockerFn, RouterHistory } from "@tanstack/react-router";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createAppHistory } from "../app-history";

/**
 * What the pages in `routes/__tests__/draft-back-forward.test.tsx` cannot do on
 * purpose: steps that meet another one on its way (w31-routine/747).
 */
let history: RouterHistory;
/** The pages that the router was told of by Back and Forward. */
let told: string[];
const release: (() => void)[] = [];

const at = () => window.location.pathname;
const settled = (page: string) =>
  vi.waitFor(() => {
    expect(at()).toBe(page);
    expect(history.location.pathname).toBe(page);
  });
const pause = () => new Promise((resolve) => setTimeout(resolve, 50));
const open = async (page: string) => {
  history.push(page, undefined, { ignoreBlocker: true });
  await settled(page);
};
const hold = (blockerFn: BlockerFn) =>
  release.push(history.block({ blockerFn, enableBeforeUnload: false }));
/** A guard whose questions are answered by the test, the last one first. */
function ask() {
  const answers: ((stays: boolean) => void)[] = [];
  hold(() => new Promise<boolean>((resolve) => void answers.push(resolve)));
  return answers;
}
/** Runs `meanwhile` at the moment the app sends the browser back. */
function whileReturning(meanwhile: {
  before?: () => void;
  after?: () => void;
}) {
  const go = window.history.go.bind(window.history);
  return vi.spyOn(window.history, "go").mockImplementationOnce((by) => {
    meanwhile.before?.();
    go(by);
    meanwhile.after?.();
  });
}

beforeEach(async () => {
  window.history.replaceState(null, "", "/first");
  history = createAppHistory()!;
  for (const page of ["/second", "/third", "/fourth"]) await open(page);
  told = [];
  history.subscribe(({ location, action }) => {
    if (action.type !== "PUSH") told.push(location.pathname);
  });
});
afterEach(() => {
  release.splice(0).forEach((stop) => stop());
  history.destroy();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

it("lets a step pass at once that nobody holds", async () => {
  hold(() => false);
  const go = vi.spyOn(window.history, "go");
  window.history.back();
  await settled("/third");
  expect(told).toEqual(["/third"]);
  expect(go).not.toHaveBeenCalled();
});

it("undoes a step that is refused without a question", async () => {
  hold(() => true);
  window.history.go(-3);
  await pause();
  await settled("/fourth");
  expect(told).toEqual([]);
});

it.each(["before", "after"] as const)(
  "returns to the page when Back is pressed again just %s it is sent there",
  async (when) => {
    const answers = ask();
    whileReturning({ [when]: () => window.history.back() });
    window.history.back();
    await pause();
    await settled("/fourth");
    expect(told).not.toContain("/third");
    answers.at(-1)!(false);
    await pause();
    await settled("/second");
  },
);

it("leaves when the answer comes before the browser is back", async () => {
  const answers = ask();
  const go = whileReturning({ after: () => answers[0](false) });
  window.history.back();
  await vi.waitFor(() => expect(told).toEqual(["/third"]));
  await pause();
  await settled("/third");
  // Chromium would count a second step back to the page from that page.
  expect(go.mock.calls).toEqual([[1], [-1]]);
});

it("holds the next page too when the first was left on the way back to it", async () => {
  hold(() => at() !== "/fourth" && history.location.pathname === "/fourth");
  whileReturning({ after: () => void open("/saved") });
  window.history.back();
  await settled("/saved");
  await pause();

  window.history.back();
  await settled("/third");
  await open("/another");
  const answers = ask();
  window.history.back();
  await pause();
  expect(answers).toHaveLength(1);
  await settled("/another");
});

it("asks each guard in turn, and stays when the second says so", async () => {
  const first = ask();
  const second = ask();
  window.history.back();
  await pause();
  expect([first.length, second.length]).toEqual([1, 0]);
  await settled("/fourth");
  first[0](false);
  await pause();
  expect([first.length, second.length]).toEqual([1, 1]);
  second[0](true);
  await pause();
  await settled("/fourth");
  expect(told).toEqual([]);
});
