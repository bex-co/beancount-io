import {
  clearMemoizedGiteaClients,
  createAnonymousGiteaClient,
  createGiteaClient,
  createGiteaClientFromAuthHeader,
  createGiteaTokenClient,
} from "@/features/gitea/service/gitea-client-factory";

jest.mock("@/config", () => ({
  config: {
    env: "test",
    port: 8000,
    gitea: {
      hostName: "gitea-test",
      httpPort: 3123,
      baseUrl: "http://gitea-test:3123",
    },
    webhookToken: "",
    backendV2: { hostName: "backend-v2", httpPort: 4104, adminToken: "" },
  },
}));

describe("gitea-client-factory", () => {
  beforeEach(() => {
    clearMemoizedGiteaClients();
    jest.restoreAllMocks();
  });

  it("forwards the Authorization header verbatim and defaults format json", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ login: "alice" }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const client = createGiteaClientFromAuthHeader("token sha1sha1");
    const res = await client.user.userGetCurrent();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(String(url)).toBe("http://gitea-test:3123/api/v1/user");
    expect((init.headers as Record<string, string>).Authorization).toBe(
      "token sha1sha1",
    );
    // format:"json" default → response.data is populated (the branch's
    // hard-won integration fix; without it .data stays null)
    expect(res.data).toEqual({ login: "alice" });
  });

  it.each([
    ["CJK", '"账本"\\\n' + "账本".repeat(700)],
    ["2,048 characters with emoji", "a".repeat(1024) + "😀".repeat(1024)],
  ])(
    "sends a long %s repository description as ASCII JSON",
    async (_, description) => {
      const fetchSpy = jest
        .spyOn(global, "fetch")
        .mockResolvedValue(Response.json({ description }));
      const client = createGiteaClientFromAuthHeader("token fixture");

      const result = await client.repos.repoEdit("alice", "books", {
        description,
        private: true,
      });

      const [url, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
      const body = String(init.body);
      expect(url).toBe("http://gitea-test:3123/api/v1/repos/alice/books");
      expect(init.headers).toMatchObject({
        Authorization: "token fixture",
        "Content-Type": "application/json",
      });
      expect(Buffer.byteLength(body, "utf8")).toBe(body.length);
      expect(JSON.parse(body)).toEqual({ description, private: true });
      expect(result.data.description).toBe(description);
    },
  );

  it("memoizes per credential and separates distinct credentials", () => {
    const a1 = createGiteaClientFromAuthHeader("Basic aaa");
    const a2 = createGiteaClientFromAuthHeader("Basic aaa");
    const b = createGiteaClientFromAuthHeader("Basic bbb");
    expect(a1).toBe(a2);
    expect(a1).not.toBe(b);
  });

  it("basic/token helpers produce the same instances as the header form", () => {
    const viaHelper = createGiteaClient("u", "p");
    const header = `Basic ${Buffer.from("u:p").toString("base64")}`;
    expect(createGiteaClientFromAuthHeader(header)).toBe(viaHelper);
    const tokenClient = createGiteaTokenClient("t1");
    expect(createGiteaClientFromAuthHeader("token t1")).toBe(tokenClient);
  });

  it("sends no Authorization header for anonymous public reads", async () => {
    const fetchSpy = jest.spyOn(global, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ id: 1, private: false }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );

    const client = createAnonymousGiteaClient();
    await client.repos.repoGet("alice", "public-ledger", { format: "json" });

    const [, init] = fetchSpy.mock.calls[0] as [string, RequestInit];
    expect(
      (init.headers as Record<string, string>).Authorization,
    ).toBeUndefined();
  });
});
