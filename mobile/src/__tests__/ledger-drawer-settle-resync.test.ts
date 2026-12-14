import fs from "fs";
import path from "path";
import ts from "typescript";
import {
  RESYNC_QUIET_MS,
  RESYNC_STALL_MS,
  RESYNC_TICK_MS,
  createSettleResync,
  type ResyncClock,
} from "../components/ledger-drawer/settle-resync";

// A clock the test advances by hand. `tick(gap)` stands for one interval
// callback arriving `gap` ms after the previous one: a gap far above the
// interval is a JS thread that was busy in between.
function fakeClock() {
  let time = 1_000;
  let handle = 0;
  const live = new Map<number, () => void>();
  const clock: ResyncClock = {
    now: () => time,
    setInterval: (tick, ms) => {
      expect(ms).toBe(RESYNC_TICK_MS);
      handle += 1;
      live.set(handle, tick);
      return handle;
    },
    clearInterval: (h) => {
      live.delete(h as number);
    },
  };
  return {
    clock,
    live: () => live.size,
    tick(gap = RESYNC_TICK_MS) {
      time += gap;
      for (const fn of [...live.values()]) fn();
    },
    advanceQuietly(ms: number) {
      for (let spent = 0; spent < ms; spent += RESYNC_TICK_MS) this.tick();
    },
  };
}

test("a settle sends the resting style again at once", () => {
  const c = fakeClock();
  let sends = 0;
  createSettleResync(() => (sends += 1), c.clock).settled();
  expect(sends).toBe(1);
});

test("a responsive JS thread ends the watch with no further sends", () => {
  const c = fakeClock();
  let sends = 0;
  createSettleResync(() => (sends += 1), c.clock).settled();
  c.advanceQuietly(RESYNC_QUIET_MS + RESYNC_TICK_MS);
  expect(sends).toBe(1);
  expect(c.live()).toBe(0);
});

// The w23-routine/435 case: the thread is blocked through the second in which
// Reanimated would copy the closing value into React, so the value is lost.
test("a long task after the settle sends it again and keeps watching", () => {
  const c = fakeClock();
  let sends = 0;
  createSettleResync(() => (sends += 1), c.clock).settled();
  c.tick();
  c.tick(2_000);
  expect(sends).toBe(2);
  // The quiet period restarts from that send, not from the settle.
  c.advanceQuietly(RESYNC_QUIET_MS - 2 * RESYNC_TICK_MS);
  expect(c.live()).toBe(1);
  c.tick(RESYNC_STALL_MS);
  expect(sends).toBe(3);
  c.advanceQuietly(RESYNC_QUIET_MS + RESYNC_TICK_MS);
  expect(sends).toBe(3);
  expect(c.live()).toBe(0);
});

test("a gap just under the stall threshold is not a long task", () => {
  const c = fakeClock();
  let sends = 0;
  createSettleResync(() => (sends += 1), c.clock).settled();
  c.tick(RESYNC_STALL_MS - 1);
  expect(sends).toBe(1);
});

test("a new settle restarts the watch instead of adding a second one", () => {
  const c = fakeClock();
  let sends = 0;
  const resync = createSettleResync(() => (sends += 1), c.clock);
  resync.settled();
  c.tick();
  resync.settled();
  expect(sends).toBe(2);
  expect(c.live()).toBe(1);
  resync.stop();
  expect(c.live()).toBe(0);
  c.tick(5_000);
  expect(sends).toBe(2);
});

// The wiring the helper depends on: every spring that rests the drawer reports
// its settle, and the content's animated style reads the resync value so a
// bump re-sends it. Without these the helper above never runs.
test("both drawer springs report their settle and the content style reads the resync value", () => {
  const file = path.join(
    __dirname,
    "../components/ledger-drawer/ledger-drawer.tsx",
  );
  const source = ts.createSourceFile(
    "ledger-drawer.tsx",
    fs.readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const springs: ts.CallExpression[] = [];
  let contentStyleBody = "";
  function visit(node: ts.Node): void {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(source) === "withSpring"
    ) {
      springs.push(node);
    }
    if (
      ts.isVariableDeclaration(node) &&
      node.name.getText(source) === "contentStyle" &&
      node.initializer
    ) {
      contentStyleBody = node.initializer.getText(source);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);

  expect(springs.length).toBe(2);
  for (const spring of springs) {
    const callback = spring.arguments[2];
    expect(callback === undefined).toBe(false);
    expect(/runOnJS\(onSettled\)\(\)/.test(callback.getText(source))).toBe(
      true,
    );
  }
  expect(/\bresync\.value\b/.test(contentStyleBody)).toBe(true);
  expect(/\bprogress\.value\b/.test(contentStyleBody)).toBe(true);
});
