import fs from "fs";
import path from "path";
import { homeRefresh } from "../home-refresh";

// w23-routine/351: Home registered its pull handler as the add flow's
// after-save callback, so a save turned `refreshing` on while the form covered
// Home, and iOS left Home scrolled a control's height down with a blank band.
const setup = (refetch: () => Promise<void>) => {
  const log: string[] = [];
  const refresh = homeRefresh({
    setRefreshing: (value) => log.push(`refreshing:${value}`),
    refetchAll: () => {
      log.push("refetch");
      return refetch();
    },
  });
  return { log, refresh };
};

const deferred = () => {
  let release: () => void = () => undefined;
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release: () => release() };
};

describe("Home's refreshes", () => {
  it("a save from + refetches without touching the pull spinner", async () => {
    const pending = deferred();
    const { log, refresh } = setup(() => pending.promise);
    const done = refresh.afterAdd();
    expect(log).toEqual(["refetch"]);
    pending.release();
    await done;
    expect(log).toEqual(["refetch"]);
  });

  it("a pull shows the spinner until its refetch settles", async () => {
    const pending = deferred();
    const { log, refresh } = setup(() => pending.promise);
    const done = refresh.onPull();
    expect(log).toEqual(["refreshing:true", "refetch"]);
    pending.release();
    await done;
    expect(log).toEqual(["refreshing:true", "refetch", "refreshing:false"]);
  });

  it("a pull whose refetch throws still lets the spinner go", async () => {
    const { log, refresh } = setup(() => Promise.reject(new Error("offline")));
    await refresh.onPull().catch(() => undefined);
    expect(log).toEqual(["refreshing:true", "refetch", "refreshing:false"]);
  });

  it("Home registers the refetch, never the pull, for both add flows", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "home-screen.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(source.match(/AddTransactionCallback\.setFn\([^)]*\)/g)).toEqual([
      "AddTransactionCallback.setFn(afterAdd)",
      "AddTransactionCallback.setFn(afterAdd)",
    ]);
    expect(source.includes("refreshing={refreshing}onRefresh={onPull}")).toBe(
      true,
    );
  });
});
