import { createServer as createHttpServer } from "node:http";
import { createServer, type AddressInfo, type Server } from "node:net";
import { Writable } from "node:stream";
import { ApolloServer } from "@apollo/server";
import Router from "@koa/router";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import Koa from "koa";
import cron from "node-cron";
import { Pool } from "pg";
import winston from "winston";
import { users } from "@/features/auth/data/user-model/schema";
import { JobScheduler } from "@/scheduler/job-scheduler";
import { formatError } from "@/server/graphql/format-error";
import { errorLoggingPlugin } from "@/server/graphql/plugins/error-logging";
import { koaErrorListener } from "@/server/koa-error-listener";
import { restErrorMiddleware } from "@/server/rest/error-middleware";
import { asyncContext } from "@/shared/async-context";
import { InternalServerError } from "@/shared/errors";
import { logger } from "@/shared/logger";

// The deployed logger: production's winston JSON format, one line per entry.
jest.mock("@/config/config", () => {
  const actual =
    jest.requireActual<typeof import("@/config/config")>("@/config/config");
  return { ...actual, config: { ...actual.config, env: "production" } };
});

/**
 * Every line a failed query writes, as the production logger writes it. The
 * real `pg` client reads a unique violation off a loopback socket, in the
 * bytes Postgres sends, and the real Drizzle raises its error from it. No line
 * may carry a value the statement held, and each keeps the statement and what
 * Postgres names.
 */

const EMAIL = "ada@example.com";
const HASH = "$2a$10$fixtureHashOfNoPassword";
const STATEMENT = 'update "users" set "password" = $1, "email" = $2';
const VIOLATION = {
  code: "23505",
  constraint: "users_email_idx",
  table: "users",
};

const packet = (type: string, body: string): Buffer => {
  const length = Buffer.alloc(4);
  length.writeInt32BE(4 + Buffer.byteLength(body));
  return Buffer.concat([Buffer.from(type), length, Buffer.from(body)]);
};
const READY = packet("Z", "I");
const REFUSAL = packet(
  "E",
  [
    "SERROR",
    "VERROR",
    "C23505",
    'Mduplicate key value violates unique constraint "users_email_idx"',
    `DKey (email)=(${EMAIL}) already exists.`,
    "spublic",
    "tusers",
    "nusers_email_idx",
    "Fnbtinsert.c",
    "L666",
    "R_bt_check_unique",
    "",
  ].join("\0") + "\0",
);
const SYNC = packet("S", "");

/** The line's text, and the fields winston hands a transport beside it. */
const written: string[] = [];
const fields: Record<string, unknown>[] = [];

let postgres: Server;
let pool: Pool;
let error: Error;

beforeAll(async () => {
  postgres = createServer((socket) => {
    socket.once("data", () => {
      socket.write(Buffer.concat([packet("R", "\0\0\0\0"), READY]));
      socket.on("data", (chunk: Buffer) => {
        if (chunk.subarray(-SYNC.length).equals(SYNC))
          socket.write(Buffer.concat([REFUSAL, READY]));
      });
    });
  });
  await new Promise<void>((done) => postgres.listen(0, "127.0.0.1", done));
  pool = new Pool({
    host: "127.0.0.1",
    port: (postgres.address() as AddressInfo).port,
    user: "fixture",
    database: "fixture",
    ssl: false,
  });
  error = await drizzle(pool)
    .update(users)
    .set({ email: EMAIL, password: HASH })
    .where(eq(users.id, "usr_1"))
    .then(
      () => new Error("the update did not fail"),
      (reason: Error) => reason,
    );

  const winstonInstance = (
    logger as unknown as { winstonInstance: winston.Logger }
  ).winstonInstance;
  winstonInstance.clear();
  winstonInstance.add(
    new winston.transports.Stream({
      format: winston.format((info) => {
        fields.push({ ...info });
        return info;
      })(),
      stream: new Writable({
        write(chunk, _encoding, done) {
          written.push(...String(chunk).trim().split("\n"));
          done();
        },
      }),
    }),
  );
});

afterAll(async () => {
  await pool.end();
  await new Promise((done) => postgres.close(done));
});

beforeEach(() => {
  written.length = 0;
  fields.length = 0;
});

/** The one line written, once it is known to hold no value. */
function theLine(): Record<string, unknown> {
  expect(written).toHaveLength(1);
  // Loki is sent each field beside the text.
  for (const text of [written[0], JSON.stringify(fields)]) {
    expect(text).not.toContain(EMAIL);
    expect(text).not.toContain(HASH);
  }
  return JSON.parse(written[0]) as Record<string, unknown>;
}

/** What `path` answers when the app's middleware is `use`. */
async function answerOf(use: Koa.Middleware, router: Router) {
  const app = new Koa();
  app.on("error", koaErrorListener(router));
  app.use(use);
  const server = createHttpServer(app.callback());
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  try {
    const { port } = server.address() as AddressInfo;
    const response = await fetch(`http://127.0.0.1:${port}/fixture`);
    return { status: response.status, body: await response.text() };
  } finally {
    await new Promise((done) => server.close(done));
  }
}

const overRest = (thrown: Error) => {
  const router = new Router();
  router.get("/fixture", restErrorMiddleware(), () => {
    throw thrown;
  });
  return answerOf(router.routes() as unknown as Koa.Middleware, router);
};

const overGraphql = async (thrown: Error) => {
  const server = new ApolloServer({
    typeDefs: "type Query { fixture: Int }",
    resolvers: {
      Query: {
        fixture: () => {
          throw thrown;
        },
      },
    },
    plugins: [errorLoggingPlugin],
    formatError,
  });
  const { body } = await server.executeOperation({ query: "{ fixture }" });
  await server.stop();
  return body.kind === "single" ? body.singleResult.errors : undefined;
};

it("starts from an error that holds the values", () => {
  expect(error.message).toContain(STATEMENT);
  expect(error.message).toContain(EMAIL);
  expect(error.message).toContain(HASH);
  expect(JSON.stringify(error.cause)).toContain(EMAIL);
});

it("REST", async () => {
  const answer = await overRest(error);

  expect(theLine()).toMatchObject({
    module: "rest-errors",
    message: expect.stringContaining(STATEMENT),
    stack: expect.stringMatching(/ = \$\d+\n {4}at /),
    cause: VIOLATION,
  });
  expect(answer.status).toBe(500);
  expect(JSON.parse(answer.body)).toEqual({
    ok: false,
    error: { code: "INTERNAL_SERVER_ERROR", message: "Internal server error" },
  });
});

it("GraphQL", async () => {
  const errors = await overGraphql(error);

  expect(theLine()).toMatchObject({
    module: "graphql-errors",
    message: expect.stringContaining(STATEMENT),
    originalError: expect.stringContaining(STATEMENT),
    cause: VIOLATION,
  });
  expect(errors).toEqual([
    expect.objectContaining({
      message: "Internal server error",
      extensions: { code: "INTERNAL_SERVER_ERROR" },
    }),
  ]);
});

it("Koa", async () => {
  const answer = await answerOf(() => {
    throw error;
  }, new Router());

  expect(theLine()).toMatchObject({
    module: "start-server",
    error: expect.stringContaining(STATEMENT),
    stack: expect.stringMatching(/ = \$\d+\n {4}at /),
    cause: VIOLATION,
  });
  expect(answer).toEqual({ status: 500, body: "Internal Server Error" });
});

it("a scheduled job, outside a request", async () => {
  let run = async (): Promise<void> => undefined;
  const schedule = jest.spyOn(cron, "schedule").mockImplementation(((
    _when: string,
    task: () => Promise<void>,
  ) => {
    run = task;
    return { stop: () => undefined };
  }) as never);
  jest
    .spyOn(
      JobScheduler.prototype as unknown as { getJobConfigs(): unknown[] },
      "getJobConfigs",
    )
    .mockReturnValue([
      {
        name: "fixture",
        schedule: "* * * * *",
        enabled: true,
        task: () => Promise.reject(error),
      },
    ]);
  new JobScheduler({} as never, {} as never).start();
  expect(schedule).toHaveBeenCalledTimes(1);
  written.length = 0;
  fields.length = 0;

  await run();

  expect(theLine()).toMatchObject({
    job: "fixture",
    error: {
      message: expect.stringContaining(STATEMENT),
      cause: VIOLATION,
    },
    stack: expect.stringMatching(/^ {4}at /),
  });
});

describe("a domain error whose cause is the query's", () => {
  const wrapped = () =>
    Object.assign(new InternalServerError("Could not change the email"), {
      cause: error,
    });
  const CAUSE = {
    message: expect.stringContaining(STATEMENT),
    cause: VIOLATION,
  };

  it("REST", async () => {
    const answer = await overRest(wrapped());

    expect(theLine()).toMatchObject({
      message: "REST error Could not change the email",
      cause: CAUSE,
    });
    expect(JSON.parse(answer.body)).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_SERVER_ERROR",
        message: "Could not change the email",
      },
    });
  });

  it("GraphQL", async () => {
    await overGraphql(wrapped());

    expect(theLine()).toMatchObject({
      originalError: "Could not change the email",
      cause: CAUSE,
    });
  });
});

describe("a line that logs the error itself", () => {
  const CAUSE = {
    ...VIOLATION,
    severity: "ERROR",
    routine: "_bt_check_unique",
  };

  it("among its meta", () => {
    logger.child({ module: "fixture" }).warn("Update failed", {
      attempts: [{ error }],
      userId: "usr_1",
    });

    expect(theLine()).toMatchObject({
      message: "Update failed",
      userId: "usr_1",
      attempts: [
        { error: { query: expect.stringContaining(STATEMENT), cause: CAUSE } },
      ],
    });
  });

  it("as its meta, in a request and outside one", () => {
    logger.error("Update failed", error);
    expect(theLine()).toMatchObject({
      message: expect.stringContaining(STATEMENT),
      query: expect.stringContaining(STATEMENT),
      stack: expect.stringMatching(/ = \$\d+\n {4}at /),
      cause: CAUSE,
    });

    written.length = 0;
    fields.length = 0;
    asyncContext.run({ requestId: "req_1" }, () =>
      logger.error("Update failed", error),
    );
    expect(theLine()).toMatchObject({
      requestId: "req_1",
      query: expect.stringContaining(STATEMENT),
      cause: CAUSE,
    });
  });

  it("and leaves the error as it was", () => {
    const { params } = error as unknown as { params: unknown[] };
    const { cause, message, stack } = error;

    logger.error("Update failed", { error });

    expect(error).toMatchObject({ params: expect.arrayContaining([EMAIL]) });
    expect((error as unknown as { params: unknown[] }).params).toBe(params);
    expect(error.cause).toBe(cause);
    expect(error.cause).toMatchObject({
      code: "23505",
      detail: expect.stringContaining(EMAIL),
    });
    expect([error.message, error.stack]).toEqual([message, stack]);
  });
});
