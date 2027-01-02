// GENERATED FILE — do not edit manually.
// Run: yarn generate-agent-tool-types (from backend-cluster/backend-v2)
// Source: src/features/ai-agent/tools/*-tool.ts
//
// Zero runtime dependencies — safe to copy to any consumer (e.g. dashboard/).

/** Maps tool name → its input argument type (what the AI model sends). */
export type AgentToolInputs = {
  runBqlQuery: {
    query: string;
  };
  readLedgerFiles: {
    files: Array<
      {
        path: string;
        start_line?: number;
        startLine?: number;
        end_line?: number;
        endLine?: number;
      }
    >;
  };
  listLedgerFiles: {
    dir_path?: string;
  };
  parseReceipt: {
    objectKey?: string;
    s3ObjectKey?: string;
    receiptObjectKey?: string;
  };
  editLedgerFiles: {
    description?: string;
    message?: string;
    files: Array<
      | {
        operation: "create";
        path: string;
        content: string;
      }
      | {
        operation: "update";
        path: string;
        old_string: string;
        new_string: string;
      }
      | {
        operation: "replace";
        path: string;
        content: string;
        sha?: string;
      }
      | {
        operation: "delete";
        path: string;
        sha?: string;
      }
    >;
  };
  insertReceiptTransaction: {
    receiptObjectKey?: string;
    objectKey?: string;
    s3ObjectKey?: string;
    date: | string
    | null;
    payee: string;
    description: string;
    amount: string;
    currency: string;
    expenseAccount: string;
    paymentAccount: string;
    documentAccount: string;
  };
};

export type AgentToolName = keyof AgentToolInputs;

/** Maps tool name → its structured output type. */
export type AgentToolOutputs = {
  runBqlQuery: | {
    ok: true;
    result: string;
  }
  | {
    ok: false;
    error: string;
    errorCode?: string;
    errorHint?: string;
    retryAfter?: number;
    newLedgerErrors?: string;
    limitOwner?: string;
    reasonCode?: string;
    requestInProgress?: boolean;
    possibleDuplicates?: Record<string, never>[];
  };
  readLedgerFiles: | {
    ok: true;
    result: Array<
      {
        path: string;
        startLine: number;
        endLine: number;
        totalLines: number;
        content: string;
        sha: string;
        lossy?: true;
      }
    >;
  }
  | {
    ok: false;
    error: string;
    errorCode?: string;
    errorHint?: string;
    retryAfter?: number;
    newLedgerErrors?: string;
    limitOwner?: string;
    reasonCode?: string;
    requestInProgress?: boolean;
    possibleDuplicates?: Record<string, never>[];
  };
  listLedgerFiles: | {
    ok: true;
    result: Array<
      {
        path: string;
        name: string;
        type: "file" | "dir";
        size: number;
        sha: string;
        lastCommitSha: | string
        | null;
        lastCommitterDate: | string
        | null;
        lastAuthorDate: | string
        | null;
      }
    >;
  }
  | {
    ok: false;
    error: string;
    errorCode?: string;
    errorHint?: string;
    retryAfter?: number;
    newLedgerErrors?: string;
    limitOwner?: string;
    reasonCode?: string;
    requestInProgress?: boolean;
    possibleDuplicates?: Record<string, never>[];
  };
  parseReceipt: | {
    ok: true;
    result: {
      date: | string
      | null;
      payee: string;
      description: string;
      amount: number;
      currency?: | string
      | null;
      sourceAccount?: string;
      targetAccount?: string;
    };
  }
  | {
    ok: false;
    error: string;
    errorCode?: string;
    errorHint?: string;
    retryAfter?: number;
    newLedgerErrors?: string;
    limitOwner?: string;
    reasonCode?: string;
    requestInProgress?: boolean;
    possibleDuplicates?: Record<string, never>[];
  };
  editLedgerFiles: | {
    ok: true;
    result: {
      summary: string;
      dry_run: boolean;
      count: number;
      operations: Array<
        {
          operation: string;
          path: string;
        }
      >;
      diff: Array<
        {
          path: string;
          diff: string;
        }
      >;
      notLoaded?: string[];
      commit?: string;
      wrote: Array<
        {
          path: string;
          line?: number;
        }
      >;
      entryHashes: string[];
      validation: {
        errorsBefore: number;
        errorsAfter: number;
        newErrors: Array<
          {
            message: string;
            source?: string;
            code?: string;
            hint?: string;
          }
        >;
        valid: boolean;
        checked?: false;
        checkError?: string;
      };
    };
  }
  | {
    ok: false;
    error: string;
    errorCode?: string;
    errorHint?: string;
    retryAfter?: number;
    newLedgerErrors?: string;
    limitOwner?: string;
    reasonCode?: string;
    requestInProgress?: boolean;
    possibleDuplicates?: Record<string, never>[];
  };
  insertReceiptTransaction: | {
    ok: true;
    result: {
      success: boolean;
    };
  }
  | {
    ok: false;
    error: string;
    errorCode?: string;
    errorHint?: string;
    retryAfter?: number;
    newLedgerErrors?: string;
    limitOwner?: string;
    reasonCode?: string;
    requestInProgress?: boolean;
    possibleDuplicates?: Record<string, never>[];
  };
};

/** UITools-compatible type for use with useChat<UIMessage<unknown, never, AgentUITools>>. */
export type AgentUITools = {
  [K in AgentToolName]: { input: AgentToolInputs[K]; output: AgentToolOutputs[K] };
};
