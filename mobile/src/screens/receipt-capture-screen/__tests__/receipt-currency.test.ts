import fs from "fs";
import path from "path";
import vm from "vm";
import ts from "typescript";

/**
 * w3-routine/697: a ¥3,800 receipt on a USD ledger was handed to the form as
 * 3800 in the ledger's currency, because the parse carried no currency. Runs
 * the real hook with React, the file system and the mutations stubbed: the
 * parse now asks for the receipt's currency, and a server older than the
 * field (production until backend-v2 ships it) is asked again without it.
 */
type ParseAnswer =
  { currency: string | null } | { throws: unknown } | { cancels: true };

const calls: string[] = [];
let answers: ParseAnswer[] = [];
let phase: Record<string, unknown> = { kind: "idle" };
let workflow: {
  startCapture: (...args: string[]) => Promise<void>;
  cancel: () => void;
};

const refs: Array<{ current: unknown }> = [];
let refIndex = 0;

const receipt = {
  date: "2026-12-01",
  payee: "Lawson Shibuya",
  description: "Groceries",
  amount: -3800,
  sourceAccount: "Assets:Cash",
  targetAccount: "Expenses:Food",
};

const parseWith =
  (document: string) => async (options: { variables: object }) => {
    calls.push(document);
    // The same stored photo and ledger, whichever document asks.
    expect(JSON.stringify(options.variables)).toBe(
      JSON.stringify({ s3ObjectKey: "tmp/key", ledgerId: "L" }),
    );
    const answer = answers.shift();
    if (!answer) throw new Error(`no answer for ${document}`);
    if ("cancels" in answer) {
      workflow.cancel();
      throw OLDER_SERVER;
    }
    if ("throws" in answer) throw answer.throws;
    return {
      data: {
        parseReceipt:
          document === "ParseReceipt"
            ? receipt
            : { ...receipt, currency: answer.currency },
      },
    };
  };

/** What Apollo 3 throws for production's HTTP 400 refusal of the field. */
const OLDER_SERVER = {
  message: "Response not successful: Received status code 400",
  graphQLErrors: [],
  networkError: {
    statusCode: 400,
    result: {
      errors: [
        {
          message:
            'Cannot query field "currency" on type "ReceiptParseResult".',
          extensions: { code: "GRAPHQL_VALIDATION_FAILED" },
        },
      ],
    },
  },
};

const QUOTA_SPENT = {
  message: "AI quota reached",
  graphQLErrors: [
    {
      message: "AI quota reached",
      extensions: { code: "RESOURCE_LIMIT_REACHED" },
    },
  ],
  networkError: null,
};

const hookExports: Record<string, any> = {};
vm.runInNewContext(
  ts.transpileModule(
    fs.readFileSync(
      path.join(__dirname, "..", "use-receipt-workflow.ts"),
      "utf8",
    ),
    {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2020,
      },
    },
  ).outputText,
  {
    exports: hookExports,
    setTimeout,
    clearTimeout,
    AbortController,
    Promise,
    Error,
    require: (id: string) => {
      const modules: Record<string, unknown> = {
        react: {
          useState: (initial: unknown) => [
            initial,
            (next: typeof phase) => {
              phase = next;
            },
          ],
          useCallback: (fn: unknown) => fn,
          useEffect: () => undefined,
          useRef: (initial: unknown) => {
            refs[refIndex] ??= { current: initial };
            return refs[refIndex++];
          },
        },
        "react-native": {
          AppState: { addEventListener: () => ({ remove: () => undefined }) },
        },
        "expo-file-system/legacy": {
          FileSystemUploadType: { BINARY_CONTENT: 0 },
          createUploadTask: () => ({
            uploadAsync: async () => ({ status: 200 }),
            cancelAsync: async () => undefined,
          }),
        },
        "@/generated-graphql/graphql": {
          useGenerateTempAssetUploadUrlMutation: () => [
            async () => ({
              data: {
                generateTempAssetUploadUrl: {
                  uploadUrl: "https://s3/put",
                  objectKey: "tmp/key",
                },
              },
            }),
          ],
          useParseReceiptWithCurrencyMutation: () => [
            parseWith("ParseReceiptWithCurrency"),
          ],
          useParseReceiptMutation: () => [parseWith("ParseReceipt")],
        },
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        "@/common/graphql-unsupported": require("../../../common/graphql-unsupported"),
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        "./receipt-utils": require("../receipt-utils"),
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        "./upload-guard": require("../upload-guard"),
      };
      if (!(id in modules)) throw new Error(`Unexpected dependency ${id}`);
      return modules[id];
    },
  },
);

// The hook's objects come from the vm's realm, which deep equality refuses.
const seen = () => JSON.parse(JSON.stringify(phase));

const parsed = (currency: string | null) => ({
  kind: "parsed",
  ...receipt,
  currency,
});

const scan = async (...scripted: ParseAnswer[]) => {
  answers = scripted;
  refIndex = 0;
  workflow = hookExports.useReceiptWorkflow();
  await workflow.startCapture("file:///r.jpg", "image/jpeg", "r.jpg", "L");
  expect(answers).toEqual([]);
};

describe("the currency a scanned receipt is read in", () => {
  beforeEach(() => {
    calls.length = 0;
    refs.length = 0;
    phase = { kind: "idle" };
  });

  it("is the receipt's own when the parser read it", async () => {
    await scan({ currency: "JPY" });
    expect(seen()).toEqual(parsed("JPY"));
    expect(calls).toEqual(["ParseReceiptWithCurrency"]);
  });

  it("is unknown when the parser could not read one, or named no code", async () => {
    await scan({ currency: null });
    expect(seen()).toEqual(parsed(null));
    await scan({ currency: "yen" });
    expect(seen()).toEqual(parsed(null));
    expect(calls).toEqual([
      "ParseReceiptWithCurrency",
      "ParseReceiptWithCurrency",
    ]);
  });

  it("is unknown on a server older than the field, which is asked again without it", async () => {
    await scan({ throws: OLDER_SERVER }, { currency: null });
    expect(seen()).toEqual(parsed(null));
    expect(calls).toEqual(["ParseReceiptWithCurrency", "ParseReceipt"]);
  });

  it("does not ask again after a refusal that ran the parser", async () => {
    await scan({ throws: QUOTA_SPENT });
    expect(seen()).toEqual({ kind: "error", message: "quota_exhausted" });
    expect(calls).toEqual(["ParseReceiptWithCurrency"]);
  });

  it("does not ask again for a scan cancelled meanwhile", async () => {
    await scan({ cancels: true });
    expect(seen()).toEqual({ kind: "idle" });
    expect(calls).toEqual(["ParseReceiptWithCurrency"]);
  });
});
