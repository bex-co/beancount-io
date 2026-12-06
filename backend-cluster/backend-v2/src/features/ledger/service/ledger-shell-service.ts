import { parseLedgerId } from "@/shared/str";
import { unwrapFavaResponse } from "@/foundation/fava";
import { InternalServerError } from "@/shared/errors";
import type { Identity } from "@/server/api/identity";
import {
  authorizeLedger,
  AuthorizedLedgerService,
} from "@/features/ledger/utils/authorize-ledger";
import { AUTHORIZATION_ACTIONS } from "@/server/api/authorization/authorization-contract";
import { assertBqlQueryWithinSizeLimit } from "@/features/ledger/utils/bql-query-size-limit";

export type ShellQueryResult = {
  resultType: "table" | "text";
  table?: {
    types: { name: string; dtype: string }[];
    rows: (string | number | boolean | null | Record<string, unknown>)[][];
    t?: string;
  };
  text?: {
    contents: string;
    t?: string;
  };
};

export type ShellTextResult = { text: string; rowCount?: number | null };

export interface ILedgerShellService {
  queryShell(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query: string;
  }): Promise<ShellQueryResult>;

  queryShellText(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query: string;
  }): Promise<ShellTextResult>;
}

export class LedgerShellService
  extends AuthorizedLedgerService
  implements ILedgerShellService
{
  async queryShell(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query: string;
  }): Promise<ShellQueryResult> {
    const { ledgerId, identity, query } = params;
    // Before authorization and before the internal hop: an absurd payload is
    // refused on sight, on every surface at once.
    assertBqlQueryWithinSizeLimit(query);
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_SHELL_READ,
      this.authDeps,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );

    const queryResult = await unwrapFavaResponse(
      favaApiClient.shell.queryShellPost(ledgerOwner, ledgerName, { query }),
      "execute shell query",
    );
    const result = queryResult.result;

    if ("types" in result && "rows" in result) {
      return {
        resultType: "table",
        table: {
          types: result.types.map((col) => ({
            name: col.name,
            dtype: col.dtype,
          })),
          // A NULL stays null here (w23-routine/075 b1): REST and MCP structured rows
          // carry it, and GraphQL's resolver turns it back into `""`.
          rows: result.rows,
          t: result.t,
        },
      };
    } else if ("contents" in result) {
      return {
        resultType: "text",
        text: { contents: result.contents, t: result.t },
      };
    } else {
      throw new InternalServerError("Unknown query result format");
    }
  }

  async queryShellText(params: {
    ledgerId: string;
    identity: Identity | undefined;
    query: string;
  }): Promise<ShellTextResult> {
    const { ledgerId, identity, query } = params;
    // Before authorization and before the internal hop: an absurd payload is
    // refused on sight, on every surface at once.
    assertBqlQueryWithinSizeLimit(query);
    await authorizeLedger(
      identity,
      ledgerId,
      AUTHORIZATION_ACTIONS.LEDGER_SHELL_READ,
      this.authDeps,
    );
    const { ledgerOwner, ledgerName } = parseLedgerId(ledgerId);
    const favaApiClient = await this.favaClientFactory.getPublicApiClient(
      ledgerId,
      identity?.userId,
    );

    const data = await unwrapFavaResponse(
      favaApiClient.shell.queryShellTextPost(ledgerOwner, ledgerName, {
        query,
      }),
      "execute shell query",
    );
    return {
      text: data.text,
      ...(data.rowCount !== undefined && { rowCount: data.rowCount }),
    };
  }
}
