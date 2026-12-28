import {
  getStatusCodeClass,
  boundedLabel,
  OVERFLOW_LABEL,
  validateHttpMethod,
  shouldSampleRequest,
  cardinalityTracker,
} from "../cardinality-control";

describe("getStatusCodeClass", () => {
  it("should group 2xx status codes", () => {
    expect(getStatusCodeClass(200)).toBe("2xx");
    expect(getStatusCodeClass(201)).toBe("2xx");
    expect(getStatusCodeClass(204)).toBe("2xx");
  });

  it("should group 3xx status codes", () => {
    expect(getStatusCodeClass(301)).toBe("3xx");
    expect(getStatusCodeClass(302)).toBe("3xx");
    expect(getStatusCodeClass(304)).toBe("3xx");
  });

  it("should group 4xx status codes", () => {
    expect(getStatusCodeClass(400)).toBe("4xx");
    expect(getStatusCodeClass(401)).toBe("4xx");
    expect(getStatusCodeClass(404)).toBe("4xx");
  });

  it("should group 5xx status codes", () => {
    expect(getStatusCodeClass(500)).toBe("5xx");
    expect(getStatusCodeClass(502)).toBe("5xx");
    expect(getStatusCodeClass(503)).toBe("5xx");
  });
});

describe("boundedLabel", () => {
  it("passes values through until the cap is reached", () => {
    const label = boundedLabel(2);
    expect(label("a")).toBe("a");
    expect(label("b")).toBe("b");
    expect(label("c")).toBe(OVERFLOW_LABEL);
  });

  it("keeps recording admitted values after the cap is reached", () => {
    const label = boundedLabel(2);
    label("a");
    label("b");
    label("c");
    expect(label("a")).toBe("a");
    expect(label("b")).toBe("b");
  });

  it("records at most the cap plus Other across many distinct values", () => {
    const label = boundedLabel(50);
    const recorded = new Set<string>();
    for (let i = 0; i < 5000; i++) {
      recorded.add(label(`value${i}`));
    }
    expect(recorded.size).toBe(51);
    expect(recorded.has(OVERFLOW_LABEL)).toBe(true);
  });

  it("keeps each cap separate", () => {
    const first = boundedLabel(1);
    const second = boundedLabel(1);
    first("a");
    expect(first("b")).toBe(OVERFLOW_LABEL);
    expect(second("b")).toBe("b");
  });
});

describe("validateHttpMethod", () => {
  it("should validate known HTTP methods", () => {
    expect(validateHttpMethod("GET")).toBe("GET");
    expect(validateHttpMethod("POST")).toBe("POST");
    expect(validateHttpMethod("PUT")).toBe("PUT");
    expect(validateHttpMethod("PATCH")).toBe("PATCH");
    expect(validateHttpMethod("DELETE")).toBe("DELETE");
    expect(validateHttpMethod("HEAD")).toBe("HEAD");
    expect(validateHttpMethod("OPTIONS")).toBe("OPTIONS");
  });

  it("should convert lowercase methods to uppercase", () => {
    expect(validateHttpMethod("get")).toBe("GET");
    expect(validateHttpMethod("post")).toBe("POST");
  });

  it("should return OTHER for unknown methods", () => {
    expect(validateHttpMethod("INVALID")).toBe("OTHER");
    expect(validateHttpMethod("CUSTOM")).toBe("OTHER");
    expect(validateHttpMethod("")).toBe("OTHER");
  });
});

describe("shouldSampleRequest", () => {
  it("should always sample error requests", () => {
    // Run multiple times to ensure consistency
    for (let i = 0; i < 100; i += 1) {
      expect(shouldSampleRequest(400, 0.1)).toBe(true);
      expect(shouldSampleRequest(404, 0.0)).toBe(true);
      expect(shouldSampleRequest(500, 0.5)).toBe(true);
    }
  });

  it("should always sample when rate is 1.0", () => {
    for (let i = 0; i < 100; i += 1) {
      expect(shouldSampleRequest(200, 1.0)).toBe(true);
    }
  });

  it("should never sample when rate is 0.0 for successful requests", () => {
    for (let i = 0; i < 100; i += 1) {
      expect(shouldSampleRequest(200, 0.0)).toBe(false);
    }
  });

  it("should sample approximately at the given rate", () => {
    const samplingRate = 0.5;
    const iterations = 10000;
    let sampledCount = 0;

    for (let i = 0; i < iterations; i += 1) {
      if (shouldSampleRequest(200, samplingRate)) {
        sampledCount += 1;
      }
    }

    const actualRate = sampledCount / iterations;
    // Allow 5% variance
    expect(actualRate).toBeGreaterThan(0.45);
    expect(actualRate).toBeLessThan(0.55);
  });
});

describe("CardinalityTracker", () => {
  beforeEach(() => {
    cardinalityTracker.reset();
  });

  it("should track unique label combinations", () => {
    cardinalityTracker.track("http_requests_total", {
      method: "GET",
      route: "/users",
      status_code: "200",
    });
    cardinalityTracker.track("http_requests_total", {
      method: "POST",
      route: "/users",
      status_code: "201",
    });

    expect(cardinalityTracker.getCount()).toBe(2);
  });

  it("should not count duplicate combinations", () => {
    const labels = { method: "GET", route: "/users", status_code: "200" };

    cardinalityTracker.track("http_requests_total", labels);
    cardinalityTracker.track("http_requests_total", labels);
    cardinalityTracker.track("http_requests_total", labels);

    expect(cardinalityTracker.getCount()).toBe(1);
  });

  it("should reset count", () => {
    cardinalityTracker.track("http_requests_total", {
      method: "GET",
      route: "/users",
      status_code: "200",
    });
    expect(cardinalityTracker.getCount()).toBe(1);

    cardinalityTracker.reset();
    expect(cardinalityTracker.getCount()).toBe(0);
  });

  it("should track different metrics separately", () => {
    cardinalityTracker.track("http_requests_total", {
      method: "GET",
      route: "/users",
    });
    cardinalityTracker.track("graphql_queries_total", {
      operation_name: "GetUser",
    });

    expect(cardinalityTracker.getCount()).toBe(2);
  });
});
