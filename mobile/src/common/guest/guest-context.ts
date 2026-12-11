import { createContext, useContext } from "react";
import type { ReactiveVar } from "@apollo/client";
import type { StashedTransaction } from "@/screens/transaction-detail-screen/open-transaction-detail";
import type { ScopedTransactionFilters } from "@/screens/transactions-screen/filters/types";
import type { ScopedSearch } from "@/screens/transactions-screen/filters/scoped-search";
import type { ExampleId, GuestView } from "./guest-state";

export const GuestContext = createContext<{
  ledgerId: ExampleId;
  transactionFilters: ReactiveVar<ScopedTransactionFilters>;
  /** A search a tag or link chip opened (w23-routine/347). */
  transactionSearch: ReactiveVar<ScopedSearch | null>;
  selectedTransaction: ReactiveVar<StashedTransaction | null>;
  navigate: (view: GuestView) => void;
  requestSignIn: () => void;
} | null>(null);

export const useGuest = () => useContext(GuestContext);
