import {
  SelectedAccount,
  SelectedPayee,
  getGlobalFn,
} from "../globalFnFactory";

describe("globalFnFactory helpers", () => {
  afterEach(() => {
    SelectedAccount.deleteFn();
    SelectedPayee.deleteFn();
  });

  it("stores and retrieves callbacks with SelectedAccount", () => {
    const handler = () => 42;
    SelectedAccount.setFn(handler);

    const stored = SelectedAccount.getFn();
    expect(stored).toBe(handler);
    expect(SelectedAccount.hasFn()).toBe(true);

    SelectedAccount.deleteFn();
    expect(SelectedAccount.getFn()).toBe(undefined);
    expect(SelectedAccount.hasFn()).toBe(false);
  });

  it("allows retrieving callbacks via getGlobalFn", () => {
    const picked: string[] = [];
    const callback = (value: string) => {
      picked.push(value);
    };
    SelectedPayee.setFn(callback);

    const lookedUp = getGlobalFn<typeof callback>("SelectedPayee");
    expect(lookedUp).toBe(callback);
    lookedUp?.("Blue Bottle");
    expect(picked).toEqual(["Blue Bottle"]);
  });

  it("returns undefined for non-existent keys", () => {
    const result = getGlobalFn("NonExistentKey");
    expect(result).toBe(undefined);
  });

  it("can store multiple different callbacks", () => {
    const callback1 = (value: string) => console.log(value);
    const callback2 = (value: string) => console.log("payee", value);

    SelectedAccount.setFn(callback1);
    SelectedPayee.setFn(callback2);

    expect(SelectedAccount.getFn()).toBe(callback1);
    expect(SelectedPayee.getFn()).toBe(callback2);
  });

  it("overwrites previous callback when setting a new one", () => {
    const callback1 = (value: string) => console.log("first", value);
    const callback2 = (value: string) => console.log("second", value);

    SelectedAccount.setFn(callback1);
    expect(SelectedAccount.getFn()).toBe(callback1);

    SelectedAccount.setFn(callback2);
    expect(SelectedAccount.getFn()).toBe(callback2);
    expect(SelectedAccount.getFn()).not.toBe(callback1);
  });
});
