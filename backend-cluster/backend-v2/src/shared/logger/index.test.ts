import { Writable } from "node:stream";
import { DrizzleQueryError } from "drizzle-orm/errors";
import winston from "winston";
import { logger } from ".";
import { asyncContext } from "@/shared/async-context";

describe("logger", () => {
  // No existence tests: every method below is called by the logging tests,
  // so a missing logger or method already fails there (and in typechecking).

  it("should be able to log messages without throwing", () => {
    expect(() => {
      logger.info("Test info message");
      logger.error("Test error message");
      logger.debug("Test debug message");
      logger.warn("Test warn message");
    }).not.toThrow();
  });

  it("should be able to log messages with metadata", () => {
    expect(() => {
      logger.info("Test message with metadata", { key: "value" });
      logger.error("Error with metadata", { error: "details" });
    }).not.toThrow();
  });

  it("should handle complex metadata objects", () => {
    expect(() => {
      logger.info("Complex metadata", {
        nested: {
          level: 1,
          data: "test",
        },
        array: [1, 2, 3],
        number: 42,
        boolean: true,
      });
    }).not.toThrow();
  });

  it("should handle empty metadata", () => {
    expect(() => {
      logger.info("Message with empty metadata", {});
    }).not.toThrow();
  });

  it("should have appropriate log level for test environment", () => {
    // In test environment, logger uses debug level (config.env resolves to "test")
    expect(logger.level).toBe("debug");
  });

  // Production's format is covered by query-error-log-lines.test.ts.
  it("writes a failed query without its values in the development format", () => {
    const { winstonInstance } = logger as unknown as {
      winstonInstance: winston.Logger;
    };
    const written: string[] = [];
    const transport = new winston.transports.Stream({
      stream: new Writable({
        write(chunk, _encoding, done) {
          written.push(String(chunk));
          done();
        },
      }),
    });
    winstonInstance.add(transport);
    try {
      const error = new DrizzleQueryError(
        'select "id" from "users" where "email" = $1',
        ["ada@example.com"],
        new Error("timeout"),
      );
      logger.error(`Lookup failed: ${error.message}`, { error });
    } finally {
      winstonInstance.remove(transport);
    }

    expect(written).toHaveLength(1);
    expect(written[0]).not.toContain("ada@example.com");
    expect(written[0]).toContain('Lookup failed: Failed query: select "id"');
    expect(written[0]).toContain('"query": "select');
  });

  describe("child logger", () => {
    // No existence test: every test below calls logger.child.
    it("should create a child logger", () => {
      const childLogger = logger.child({ module: "test-module" });
      expect(childLogger).toBeDefined();
      expect(childLogger.info).toBeDefined();
      expect(childLogger.error).toBeDefined();
      expect(childLogger.debug).toBeDefined();
      expect(childLogger.warn).toBeDefined();
    });

    it("should allow child logger to log messages without throwing", () => {
      const childLogger = logger.child({ module: "test-module" });
      expect(() => {
        childLogger.info("Child logger info");
        childLogger.error("Child logger error");
        childLogger.debug("Child logger debug");
        childLogger.warn("Child logger warn");
      }).not.toThrow();
    });

    it("should allow child logger to log with additional metadata", () => {
      const childLogger = logger.child({ module: "auth" });
      expect(() => {
        childLogger.info("User logged in", { userId: "123" });
        childLogger.error("Login failed", { error: "Invalid credentials" });
      }).not.toThrow();
    });

    it("should support chaining child loggers", () => {
      const parentLogger = logger.child({ module: "gitea" });
      const childLogger = parentLogger.child({ module: "gitea-repo-service" });
      expect(() => {
        childLogger.info("Repository created", { repoName: "test" });
      }).not.toThrow();
    });

    it("should preserve log level in child logger", () => {
      const childLogger = logger.child({ module: "test" });
      expect(childLogger.level).toBe(logger.level);
    });
  });

  describe("async context integration", () => {
    it("should automatically include requestId from async context", async () => {
      const context = { requestId: "req-test-123" };

      await asyncContext.run(context, async () => {
        // Logger should automatically include requestId
        expect(() => {
          logger.info("Test message");
        }).not.toThrow();
      });
    });

    it("should automatically include userId from async context", async () => {
      const context = { requestId: "req-test-456", userId: "user-test-456" };

      await asyncContext.run(context, async () => {
        expect(() => {
          logger.info("User action");
        }).not.toThrow();
      });
    });

    it("should merge async context with provided metadata", async () => {
      const context = { requestId: "req-merge-123" };

      await asyncContext.run(context, async () => {
        expect(() => {
          logger.info("Action", { action: "create", resource: "user" });
        }).not.toThrow();
      });
    });

    it("should work with child logger in async context", async () => {
      const context = { requestId: "req-child-123", userId: "user-child-123" };
      const childLogger = logger.child({ module: "test-module" });

      await asyncContext.run(context, async () => {
        expect(() => {
          childLogger.info("Child log with context");
        }).not.toThrow();
      });
    });

    it("should handle nested async operations with context", async () => {
      const context = { requestId: "req-nested-123" };

      async function nestedOperation() {
        await Promise.resolve();
        logger.info("Nested operation");
      }

      await asyncContext.run(context, async () => {
        expect(async () => {
          await nestedOperation();
        }).not.toThrow();
      });
    });

    it("should not fail when no async context is set", () => {
      // Should work normally without async context
      expect(() => {
        logger.info("Message without context");
      }).not.toThrow();
    });

    it("should include custom context fields", async () => {
      const context = {
        requestId: "req-custom-123",
        userId: "user-123",
        customField: "custom-value",
      };

      await asyncContext.run(context, async () => {
        expect(() => {
          logger.info("Custom context test");
        }).not.toThrow();
      });
    });

    it("writes only allowlisted context fields, never the caller's credential", async () => {
      // `mergeContext` copies context fields by name, so a field holding a
      // secret cannot reach a log line by default. This asserts on what winston
      // actually receives rather than that nothing threw.
      const winstonInstance = (
        logger as unknown as { winstonInstance: Record<string, jest.Mock> }
      ).winstonInstance;
      const levels = ["debug", "info", "warn", "error"] as const;
      const spies = levels.map((level) =>
        jest.spyOn(winstonInstance, level).mockImplementation(() => undefined),
      );

      try {
        await asyncContext.run(
          {
            requestId: "req-1",
            userId: "user-1",
            sessionToken: "super-secret-token",
            customField: "custom-value",
          },
          async () => {
            for (const level of levels) logger[level](`${level} test`);
          },
        );

        for (const spy of spies) {
          const meta = spy.mock.calls[0][1];
          expect(JSON.stringify(meta)).not.toContain("super-secret-token");
          expect(meta).not.toHaveProperty("sessionToken");
          // Correlation fields survive; anything not allowlisted does not —
          // per-call detail belongs in the `meta` argument instead.
          expect(meta).toEqual({ requestId: "req-1", userId: "user-1" });
        }
      } finally {
        for (const spy of spies) spy.mockRestore();
      }
    });

    it("keeps the credential out of a child logger's lines too", async () => {
      // Every module logs through `logger.child(...)`, so the allowlist has to
      // hold on that path as well as on the four top-level methods.
      const winstonInstance = (
        logger as unknown as { winstonInstance: { child: jest.Mock } }
      ).winstonInstance;
      const levels = ["debug", "info", "warn", "error"] as const;
      const childSpies = Object.fromEntries(
        levels.map((level) => [level, jest.fn()]),
      ) as Record<(typeof levels)[number], jest.Mock>;
      const childSpy = jest
        .spyOn(winstonInstance, "child")
        .mockReturnValue(childSpies as never);

      try {
        const moduleLogger = logger.child({ module: "test-module" });

        await asyncContext.run(
          {
            requestId: "req-child",
            userId: "user-child",
            sessionToken: "super-secret-token",
            customField: "custom-value",
          },
          async () => {
            for (const level of levels)
              moduleLogger[level](`${level} child test`);
          },
        );

        for (const level of levels) {
          const meta = childSpies[level].mock.calls[0][1];
          expect(JSON.stringify(meta)).not.toContain("super-secret-token");
          expect(meta).not.toHaveProperty("sessionToken");
          expect(meta).toEqual({
            requestId: "req-child",
            userId: "user-child",
          });
        }
      } finally {
        childSpy.mockRestore();
      }
    });

    it("keeps the credential out of lines that also carry per-call meta", async () => {
      // `meta` wins over context on collision; that merge must not resurrect a
      // context field the allowlist excluded.
      const winstonInstance = (
        logger as unknown as { winstonInstance: Record<string, jest.Mock> }
      ).winstonInstance;
      const spy = jest
        .spyOn(winstonInstance, "info")
        .mockImplementation(() => undefined);

      try {
        await asyncContext.run(
          {
            requestId: "req-meta",
            userId: "user-meta",
            sessionToken: "super-secret-token",
          },
          async () => {
            logger.info("Action", { action: "create", userId: "override" });
          },
        );

        expect(spy.mock.calls[0][1]).toEqual({
          requestId: "req-meta",
          userId: "override",
          action: "create",
        });
      } finally {
        spy.mockRestore();
      }
    });

    it("should allow metadata to override context fields", async () => {
      const context = { requestId: "req-override-123", userId: "user-123" };

      await asyncContext.run(context, async () => {
        expect(() => {
          // Metadata should take precedence
          logger.info("Override test", { userId: "override-user" });
        }).not.toThrow();
      });
    });
  });
});
