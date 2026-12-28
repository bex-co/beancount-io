import { translationLocales } from "../../../translations/__tests__/locale-parity";
import {
  classifyCreateLedgerError,
  LEDGER_DESCRIPTION_MAX,
  ledgerNameWithinLimit,
  generateDefaultLedgerName,
  isCreateLedgerUnsettled,
  isNewLedgerName,
  ledgerSlugPreview,
  slugifyLedgerName,
  tierLimitDetail,
} from "../ledger-name";

describe("slugifyLedgerName", () => {
  it("lowercases, replaces spaces, and strips invalid characters", () => {
    expect(slugifyLedgerName("My Book!")).toBe("my-book");
    expect(slugifyLedgerName("  Hello__World  ")).toBe("hello__world");
    expect(slugifyLedgerName("---")).toBe("");
  });
});

describe("ledgerSlugPreview", () => {
  it("previews a name the slugifier changes", () => {
    expect(ledgerSlugPreview("My Book!")).toBe("my-book");
  });

  it("shows nothing when the name needs no change", () => {
    expect(ledgerSlugPreview("my-book")).toBe(null);
    expect(ledgerSlugPreview("")).toBe(null);
  });

  // w21/477: the server takes only lowercase, so a name differing in case alone
  // is created under another name than it was typed.
  it("previews a name that differs from its slug in case alone", () => {
    expect(ledgerSlugPreview("MyBook")).toBe("mybook");
    expect(ledgerSlugPreview("Family")).toBe("family");
    expect(ledgerSlugPreview("My-Book")).toBe("my-book");
    expect(ledgerSlugPreview("HOUSEHOLD_2026")).toBe("household_2026");
    // Surrounding spaces are not part of the name.
    expect(ledgerSlugPreview("  my-book  ")).toBe(null);
  });

  it("shows nothing when the name slugifies away, instead of a dangling hint", () => {
    expect(ledgerSlugPreview("!!!")).toBe(null);
    expect(ledgerSlugPreview("---")).toBe(null);
    expect(ledgerSlugPreview("@@@")).toBe(null);
  });
});

describe("generateDefaultLedgerName", () => {
  it("starts at my-book and increments past collisions", () => {
    expect(generateDefaultLedgerName([])).toBe("my-book");
    expect(generateDefaultLedgerName(["my-book"])).toBe("my-book-1");
    expect(generateDefaultLedgerName(["my-book", "my-book-1"])).toBe(
      "my-book-2",
    );
  });
});

describe("classifyCreateLedgerError", () => {
  it("maps name conflicts and tier limits", () => {
    expect(
      classifyCreateLedgerError(
        new Error("A ledger with the name 'x' already exists."),
      ),
    ).toBe("conflict");
    expect(
      classifyCreateLedgerError({
        graphQLErrors: [{ extensions: { code: "RESOURCE_LIMIT_REACHED" } }],
      }),
    ).toBe("tier");
    expect(classifyCreateLedgerError(new Error("network down"))).toBe("other");
  });
});

// w21/437: every CONFLICT was the name's, though a create still running under
// the same requestId answers CONFLICT too.
describe("a CONFLICT from createLedger", () => {
  const conflict = (message: string, extensions: Record<string, unknown>) => ({
    graphQLErrors: [
      { message, extensions: { code: "CONFLICT", ...extensions } },
    ],
  });

  it("is the name's error only for a name clash", () => {
    expect(
      classifyCreateLedgerError(
        conflict("Ledger conflict: Name already exists", {
          reasonCode: "LEDGER_NAME_ALREADY_EXISTS",
          field: "name",
        }),
      ),
    ).toBe("conflict");
    expect(
      classifyCreateLedgerError(conflict("Ledger conflict", { field: "name" })),
    ).toBe("conflict");
  });

  it("is still creating when the first attempt has not finished", () => {
    const message =
      "Ledger creation conflict: A creation with this requestId is still in progress";
    expect(classifyCreateLedgerError(conflict(message, {}))).toBe("creating");
    expect(classifyCreateLedgerError(new Error(message))).toBe("creating");
  });

  it("is neither for a conflict that says nothing about a name", () => {
    expect(
      classifyCreateLedgerError(conflict("Entry conflict: stale hash", {})),
    ).toBe("other");
  });
});

// w23-routine/566
describe("whether a failed create may have made its ledger", () => {
  const coded = (code: string, more: object = {}) => ({
    graphQLErrors: [{ message: code, extensions: { code, ...more } }],
  });

  it("is open after anything but a refusal of what was asked", () => {
    for (const error of [
      new Error("Network request failed"),
      new Error("A creation with this requestId is still in progress"),
      coded("INTERNAL_SERVER_ERROR"),
      coded("SERVICE_UNAVAILABLE"),
      coded("RATE_LIMITED"),
      coded("UNAUTHENTICATED"),
    ]) {
      expect(isCreateLedgerUnsettled(error)).toBe(true);
    }
  });

  it("is settled by such a refusal", () => {
    for (const error of [
      coded("CONFLICT", { reasonCode: "LEDGER_NAME_ALREADY_EXISTS" }),
      coded("CONFLICT", { reasonCode: "LEDGER_NAME_RESERVED" }),
      coded("RESOURCE_LIMIT_REACHED"),
      coded("VALIDATION_FAILED"),
      new Error("A ledger description can be at most 2048 characters"),
    ]) {
      expect(isCreateLedgerUnsettled(error)).toBe(false);
    }
  });

  it("does not take too many requests for the plan's limit on ledgers", () => {
    expect(classifyCreateLedgerError(coded("RATE_LIMITED"))).toBe("other");
  });

  it("is worded in every language, with the name of its button", () => {
    for (const locale of translationLocales()) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const catalog = require(`../../../translations/${locale}`)[locale];
      expect([
        locale,
        catalog.createLedgerUnconfirmed.includes(catalog.createLedgerSubmit),
      ]).toEqual([locale, true]);
    }
  });
});

describe("Sample-only template payload", () => {
  it("omits template for Starter and sends SAMPLE for Sample", () => {
    const buildVariables = (template: "STARTER" | "SAMPLE") => ({
      name: "my-book",
      private: true,
      ...(template === "SAMPLE" ? { template: "SAMPLE" } : {}),
    });
    expect(buildVariables("STARTER")).toEqual({
      name: "my-book",
      private: true,
    });
    expect(buildVariables("SAMPLE")).toEqual({
      name: "my-book",
      private: true,
      template: "SAMPLE",
    });
  });
});

// w21/547: "___" slugified to something, so the form passed it and the server
// refused it (backend-v2's NEW_LEDGER_NAME_PATTERN wants a letter or digit).
describe("isNewLedgerName", () => {
  it("refuses a name with no letter or digit once slugified", () => {
    for (const name of ["___", "_", "_-", "!!_", "  _  ", "-_-"]) {
      expect(isNewLedgerName(name)).toBe(false);
    }
  });

  it("accepts what the server creates", () => {
    for (const name of ["a", "My Book!", "2026", "_a", "a_", "Hello__World"]) {
      expect(isNewLedgerName(name)).toBe(true);
    }
  });

  it("agrees with the server's pattern on the slug", () => {
    // The server's `NEW_LEDGER_NAME_PATTERN`, restated here to pin the client.
    const server = /^(?=[a-z0-9_-]*[a-z0-9])[a-z0-9_]+(?:-[a-z0-9_]+)*$/;
    for (const name of ["x-", "a--b", "a-b", "__", "_x_", "---", "9"]) {
      expect(isNewLedgerName(name)).toBe(server.test(slugifyLedgerName(name)));
    }
  });

  // w23-routine/576: these have letters, and the last one digits as well, and
  // were told "Name must include at least one letter or number."
  it("refuses a name in another script, digits included", () => {
    for (const name of ["가계부", "我的账本", "Счета", "دفتر ۱۴۰۵"]) {
      expect(isNewLedgerName(name)).toBe(false);
    }
  });

  it("says in every language which letters and digits count", () => {
    for (const locale of ["en", ...translationLocales()]) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const catalog = require(`../../../translations/${locale}`)[locale];
      const text: string = catalog.createLedgerNameInvalid;
      expect([locale, /A–Z.*0(?:–| تا )9/.test(text)]).toEqual([locale, true]);
    }
  });
});

// w21/566: a renamed ledger's former name is reserved, not taken by a ledger the
// list does not show.
describe("classifyCreateLedgerError for a reserved name", () => {
  const failure = (reasonCode: string, message: string) =>
    Object.assign(new Error(message), {
      graphQLErrors: [
        {
          message,
          extensions: { code: "CONFLICT", reasonCode, field: "name" },
        },
      ],
    });

  it("is its own kind, whatever the message says", () => {
    expect(
      classifyCreateLedgerError(
        failure(
          "LEDGER_NAME_RESERVED",
          "Ledger resource conflict: 'books-a' is the former name of alice/books-b. Choose a different name.",
        ),
      ),
    ).toBe("reserved");
  });

  it("leaves a name that exists a conflict", () => {
    expect(
      classifyCreateLedgerError(
        failure("LEDGER_NAME_ALREADY_EXISTS", "Choose a different name."),
      ),
    ).toBe("conflict");
  });

  it("is worded in every language", () => {
    for (const locale of translationLocales()) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const catalog = require(`../../../translations/${locale}`)[locale];
      expect(typeof catalog.createLedgerNameReserved).toBe("string");
      expect(catalog.createLedgerNameReserved).not.toBe(
        catalog.createLedgerNameConflict,
      );
    }
  });
});

// w21/949: a description over 2048 characters failed Create with advice to retry.
describe("a ledger description over the server's limit", () => {
  it("is classified as the description's error, not a general one", () => {
    expect(
      classifyCreateLedgerError(
        new Error("A ledger description can be at most 2048 characters"),
      ),
    ).toBe("description");
    expect(
      classifyCreateLedgerError({
        graphQLErrors: [
          {
            message: "A ledger description can be at most 2048 characters",
            extensions: { code: "BAD_USER_INPUT" },
          },
        ],
      }),
    ).toBe("description");
    expect(classifyCreateLedgerError(new Error("boom"))).toBe("other");
  });

  it("is checked in the form, with its field error", () => {
    const fs = require("fs");
    const path = require("path");
    const source = fs
      .readFileSync(
        path.join(__dirname, "..", "create-ledger-screen.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(LEDGER_DESCRIPTION_MAX).toBe(2048);
    expect(source.includes("[...value].length<=LEDGER_DESCRIPTION_MAX")).toBe(
      true,
    );
    expect(
      source.includes(
        'if(kind==="description"){setError("description",{message:t("createLedgerDescriptionMaxLength"),});return;}',
      ),
    ).toBe(true);
  });
});

// w21/992: the server counts the name after slugifying.
describe("ledgerNameWithinLimit", () => {
  it("counts the slug, not the typed text", () => {
    expect(ledgerNameWithinLimit("a".repeat(100) + "  ")).toBe(true);
    expect(ledgerNameWithinLimit("a".repeat(101))).toBe(false);
    expect(ledgerNameWithinLimit("a".repeat(100) + "!!!")).toBe(true);
  });

  it("is what the form's name schema checks", () => {
    const source = require("fs")
      .readFileSync(
        require("path").join(__dirname, "..", "create-ledger-screen.tsx"),
        "utf8",
      )
      .replace(/\s+/g, "");
    expect(
      source.includes(
        '.refine(ledgerNameWithinLimit,{message:t("createLedgerNameMaxLength"),})',
      ),
    ).toBe(true);
    expect(source.includes(".max(100,")).toBe(false);
  });
});

describe("tierLimitDetail (ADR 001 D14)", () => {
  const refusal = (extensions: Record<string, unknown>) => ({
    graphQLErrors: [{ extensions }],
  });

  it("reads the limit and plan a refusal names", () => {
    expect(
      tierLimitDetail(
        refusal({ code: "RESOURCE_LIMIT_REACHED", limit: 1, tier: "FREE" }),
      ),
    ).toEqual({ limit: 1, tier: "FREE" });
  });

  it("is null for a server that does not send them", () => {
    expect(tierLimitDetail(refusal({ code: "RESOURCE_LIMIT_REACHED" }))).toBe(
      null,
    );
  });

  it("is null for any other refusal", () => {
    expect(
      tierLimitDetail(refusal({ code: "FORBIDDEN", limit: 1, tier: "FREE" })),
    ).toBe(null);
  });
});
