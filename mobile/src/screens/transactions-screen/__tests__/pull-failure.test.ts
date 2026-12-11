import fs from "fs";
import path from "path";

// w23-routine/358: a failed pull logged "Error refreshing transactions" with
// console.error, which a dev build raises as a LogBox error over a failure the
// stale banner already reports. Source check (the screen needs the native
// runtime).
const screen = fs
  .readFileSync(path.join(__dirname, "..", "transactions-screen.tsx"), "utf8")
  .replace(/\s+/g, "");

describe("a failed pull on Transactions", () => {
  const pull = screen.slice(
    screen.indexOf("constonRefresh=async()=>{"),
    screen.indexOf("constretryFirstLoad="),
  );

  it("catches the failed refetch", () => {
    expect(pull.includes("awaitrefetch();")).toBe(true);
    expect(pull.includes("}catch")).toBe(true);
    expect(pull.includes("finally{setIsRefreshing(false);}")).toBe(true);
  });

  it("leaves the report to the screen, logging nothing", () => {
    expect(pull.includes("console.")).toBe(false);
  });
});
