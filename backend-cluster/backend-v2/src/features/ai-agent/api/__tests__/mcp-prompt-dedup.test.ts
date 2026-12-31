import type { Identity } from "@/server/api/identity";
import { plaidImportId } from "@/features/plaid/utils/plaid-constants";
import { MCP_PROMPTS, renderPrompt } from "../mcp-prompts";

/**
 * w2/142. The staging tools flag no duplicates, so this step is the only check
 * before a staged bank row is booked. Two sources word one transaction
 * differently, so a transfer's other side and an entry another source recorded
 * are asked about whatever their description, as Layers 2b and 2c of
 * skills/beancount-import/references/dedup.md have it.
 */
const identity: Identity = {
  userId: "user-123",
  method: "apikey",
  scopes: new Set(["ledger.read", "ledger.write"]),
  tokenId: "tok_1",
};

/** Step 3 of the served playbook, line wrapping collapsed. */
const dedupStep = (): string => {
  const descriptor = MCP_PROMPTS.find(
    (prompt) => prompt.name === "categorize-imports",
  )!;
  const text = renderPrompt(descriptor, {}, identity).replace(/\s+/g, " ");
  return text.slice(text.indexOf("3. Dedup."), text.indexOf("4. Suggest."));
};

describe("categorize-imports finds a booked row under other wording", () => {
  it("reads every posting near the date, with what tells its source and other side", () => {
    expect(dedupStep()).toContain(
      "Run `SELECT date, flag, payee, narration, position, other_accounts, entry_meta('import-id')` over the source account's postings within three days of its date, and take those at the same amount",
    );
  });

  it("asks about a transfer's other side and another source's entry whatever the description", () => {
    const [, anyWording = ""] =
      /a match is a \*suspected duplicate\* whatever its description when it is: (.*?) Any other match/.exec(
        dedupStep(),
      ) ?? [];
    expect(anyWording).toContain("a transfer's other side");
    expect(anyWording).toContain("an entry another source recorded");
    // The prefix that is not another source is the one a hosted import writes.
    expect(anyWording).toContain(
      `an \`import-id\` that does not start with \`${plaidImportId("")}\``,
    );
  });

  it("keeps the similar-description test for every other match", () => {
    expect(dedupStep()).toContain(
      "Any other match, with no `import-id` or a `plaid:` one, is a suspected duplicate when its description is similar.",
    );
    expect(dedupStep()).toContain("Never silently skip one");
  });

  // w31-routine/675. Plaid names the pending charge a posted one replaces only
  // when it can match the two, and without that link the import refuses nothing.
  it("asks about an imported pending charge whatever its amount, and corrects it", () => {
    const [, pending = ""] =
      /(A charge imported while it was pending .*?) Show each suspected/.exec(
        dedupStep(),
      ) ?? [];
    expect(pending).toContain(
      "from 14 days before its date to three days after",
    );
    expect(pending).toContain(
      `an entry flagged \`!\` with a \`${plaidImportId("")}\` \`import-id\` and the same payee is a suspected duplicate whatever its amount`,
    );
    expect(pending).toContain("correct that entry with `updateEntrySource`");
    expect(pending).toContain("then discard the candidate");
  });
});
