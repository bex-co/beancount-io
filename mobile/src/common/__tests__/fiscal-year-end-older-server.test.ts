import fs from "fs";
import path from "path";
import { buildSchema, parse, validate } from "graphql";

/**
 * w23-routine/314: Budget reads the ledger's `fiscal-year-end` through a
 * document of its own, so a store build that meets an older server never
 * selects a field that server lacks (mobile/AGENTS.md).
 */
describe("the fiscal year end read", () => {
  it("is a document the older server's schema accepts", () => {
    const schema = buildSchema(
      fs.readFileSync(
        path.join(__dirname, "fixtures", "older-server.schema.graphql"),
        "utf8",
      ),
    );
    const document = fs.readFileSync(
      path.join(
        __dirname,
        "..",
        "graphql",
        "queries",
        "ledgerFiscalYearEnd.graphql",
      ),
      "utf8",
    );
    expect(validate(schema, parse(document))).toEqual([]);
  });
});
