import type { Adapter, AdapterPayload } from "oidc-provider";

/** Passes every call to another adapter; a subclass overrides what it changes. */
export class DelegatingAdapter implements Adapter {
  constructor(protected readonly inner: Adapter) {}

  upsert(
    id: string,
    payload: AdapterPayload,
    expiresIn: number,
  ): ReturnType<Adapter["upsert"]> {
    return this.inner.upsert(id, payload, expiresIn);
  }

  find(id: string): ReturnType<Adapter["find"]> {
    return this.inner.find(id);
  }

  findByUserCode(userCode: string): ReturnType<Adapter["findByUserCode"]> {
    return this.inner.findByUserCode(userCode);
  }

  findByUid(uid: string): ReturnType<Adapter["findByUid"]> {
    return this.inner.findByUid(uid);
  }

  consume(id: string): ReturnType<Adapter["consume"]> {
    return this.inner.consume(id);
  }

  destroy(id: string): ReturnType<Adapter["destroy"]> {
    return this.inner.destroy(id);
  }

  revokeByGrantId(grantId: string): ReturnType<Adapter["revokeByGrantId"]> {
    return this.inner.revokeByGrantId(grantId);
  }
}
