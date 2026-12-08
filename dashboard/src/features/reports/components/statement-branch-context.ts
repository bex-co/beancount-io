import { createContext } from "react";

export type BranchChoices = Readonly<Partial<Record<string, boolean>>>;
export type TableChoices = Readonly<Partial<Record<string, BranchChoices>>>;

export interface StatementBranchState {
  tables: TableChoices;
  setBranch: (table: string, account: string, open: boolean) => void;
}

export const StatementBranchContext =
  createContext<StatementBranchState | null>(null);
