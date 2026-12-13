import fs from "fs";
import path from "path";
import { homeRefresh } from "../home-refresh";

// w23-routine/351: Home registered its pull handler as the add flow's
// after-save callback, so a save turned `refreshing` on while the form covered
// Home, and iOS left Home scrolled a control's height down with a blank band.
// w23-routine/400: the after-save refetch that replaced it ran beside the
// save's own read-back and sent 11 of Home's reads twice; a save now leaves
// Home's refresh to the read-back.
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
  it("offers the pull and nothing for a save to run", () => {
    const { refresh } = setup(async () => undefined);
    expect(Object.keys(refresh)).toEqual(["onPull"]);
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

  it("Home hands the add flow no refresh, and the pull drives the spinner", () => {
    const source = fs
      .readFileSync(path.join(__dirname, "..", "home-screen.tsx"), "utf8")
      .replace(/\s+/g, "");
    expect(source.includes("globalFnFactory")).toBe(false);
    expect(source.includes("refreshing={refreshing}onRefresh={onPull}")).toBe(
      true,
    );
  });
});
