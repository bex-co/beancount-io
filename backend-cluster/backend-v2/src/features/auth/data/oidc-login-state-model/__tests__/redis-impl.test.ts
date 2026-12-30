import { createCache } from "cache-manager";
import { OidcLoginStateRedisModel } from "../redis-impl";

/** Three callers taking the same record at once. */
const takeAtOnce = <T>(take: () => Promise<T | null>) =>
  Promise.all([take(), take(), take()]);

describe("OidcLoginStateRedisModel", () => {
  const setup = () => new OidcLoginStateRedisModel({ cache: createCache() });

  it("gives a state to one of three simultaneous callbacks", async () => {
    const model = setup();
    const record = {
      nonce: "nonce",
      codeVerifier: "verifier",
      next: "/settings/general",
      linkUserId: "user-1",
    };
    await model.saveState("s1", record);

    const taken = await takeAtOnce(() => model.takeState("s1"));

    expect(taken.filter((state) => state !== null)).toEqual([record]);
    await expect(model.takeState("s1")).resolves.toBeNull();
  });

  it("gives a link ticket to one of three simultaneous starts", async () => {
    const model = setup();
    const ticket = await model.createLinkTicket("user-1");

    const taken = await takeAtOnce(() => model.takeLinkTicket(ticket));

    expect(taken.filter((userId) => userId !== null)).toEqual(["user-1"]);
    await expect(model.takeLinkTicket(ticket)).resolves.toBeNull();
  });

  it("finds nothing for a state or ticket that was never issued", async () => {
    const model = setup();
    await expect(model.takeState("unknown")).resolves.toBeNull();
    await expect(model.takeLinkTicket("unknown")).resolves.toBeNull();
  });
});
