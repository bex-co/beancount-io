"use client";

import * as React from "react";

import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/common/components/ui/command.tsx";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/common/components/ui/popover.tsx";
import { Button } from "@/common/components/ui/button.tsx";
import { defaultFilter } from "cmdk";
import { foldAccountSearch } from "@/common/lib/beancount/account-search";
import { lowercaseSearchText } from "@/common/lib/lowercase-search-text";
import { useQuery } from "@apollo/client/react";
import { GetLedgerAccountsDocument } from "@/graphql/definitions.ts";
import { Link, useHydrated, useParams } from "@tanstack/react-router";
import { isPlainClick } from "@/common/lib/navigation/is-plain-click";
import { useCallback } from "react";
import { generateAllAccountPaths } from "@/common/lib/utils/account-utils.ts";
import { createLedgerId } from "@/common/lib/utils/encode.ts";
import { useTranslations } from "@/common/hooks/use-translations.ts";
import { useSidebar } from "@/common/components/ui/sidebar.tsx";
import { AccountPath } from "@/common/components/account-name";
import { useLedgerAccountRootOrder } from "@/common/hooks/use-ledger-account-root-order";

type AccountComboboxProps = {
  children: React.ReactNode;
};

export function AccountCombobox({ children }: AccountComboboxProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const [open, setOpen] = React.useState(false);
  const [search, setSearch] = React.useState("");
  const { ledgerOwner, ledgerName } = useParams({
    from: "/ledger/$ledgerOwner/$ledgerName",
  });
  const ledgerId = createLedgerId(ledgerOwner, ledgerName);
  const rootOrder = useLedgerAccountRootOrder(ledgerId);
  const { setOpenMobile, isMobile } = useSidebar();
  const { data, loading, error, refetch } = useQuery(
    GetLedgerAccountsDocument,
    {
      variables: { ledgerId: ledgerId },
      skip: !ledgerId || !open,
    },
  );

  const onOpenChange = useCallback((nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) setSearch("");
  }, []);

  const fullAccounts = data?.getLedgerAccounts;
  const accountsLoaded = fullAccounts !== undefined;
  const accounts = React.useMemo(
    () => generateAllAccountPaths(fullAccounts ?? [], rootOrder),
    [fullAccounts, rootOrder],
  );
  // Render newly visible options in rank order when the search changes.
  const matchingAccounts = React.useMemo(() => {
    const query = search.trim();
    const foldedQuery = foldAccountSearch(query);
    if (!foldedQuery) return accounts;
    const literalQuery = lowercaseSearchText(query.normalize("NFC"));
    return accounts
      .map((account) => {
        const score = defaultFilter(foldAccountSearch(account), foldedQuery);
        const literalMatch = lowercaseSearchText(
          account.normalize("NFC"),
        ).includes(literalQuery);
        return { account, score: score && literalMatch ? score + 1 : score };
      })
      .filter(({ score }) => score > 0)
      .sort((a, b) => b.score - a.score)
      .map(({ account }) => account);
  }, [accounts, search]);
  const searchRef = React.useRef<HTMLInputElement>(null);
  const showLoading = loading && !accountsLoaded;
  const showError = Boolean(error) && !accountsLoaded && !loading;

  return (
    <div className="flex items-center space-x-4">
      <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild disabled={!hydrated}>
          {children}
        </PopoverTrigger>
        <PopoverContent
          // Names the role="dialog" popup itself, not just the input inside it.
          aria-label={t("component.accountCombobox.placeholder")}
          className={isMobile ? "w-[min(18rem,calc(100vw-1rem))] p-0" : "p-0"}
          side={isMobile ? "bottom" : "right"}
          align={isMobile ? "end" : "start"}
          collisionPadding={8}
        >
          <Command
            label={t("component.accountCombobox.placeholder")}
            shouldFilter={false}
          >
            <CommandInput
              ref={searchRef}
              placeholder={t("component.accountCombobox.placeholder")}
              value={search}
              onValueChange={setSearch}
            />
            <CommandList label={t("component.accountCombobox.accountList")}>
              {showLoading ? (
                <div
                  className="py-6 text-center text-sm text-muted-foreground"
                  role="status"
                >
                  {t("common.loadingData")}
                </div>
              ) : showError ? (
                <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
                  <p className="text-sm text-muted-foreground">
                    {t("common.failedToLoadData")}
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      // The loading view replaces this button; give focus to
                      // the search input first so the keyboard keeps a home
                      // through the retry and after it (w4/274).
                      searchRef.current?.focus();
                      void refetch();
                    }}
                    onKeyDown={(event) => {
                      // cmdk's Command root cancels every Enter that reaches
                      // it, and a failed read leaves no item for it to select,
                      // so the key was swallowed and this button never fired.
                      // Stop the bubble instead of preventing anything: the
                      // browser still performs the button's own activation, so
                      // the retry runs exactly once. Space was never affected.
                      if (event.key === "Enter") {
                        event.stopPropagation();
                      }
                    }}
                  >
                    {t("common.tryAgain")}
                  </Button>
                </div>
              ) : (
                <>
                  <CommandEmpty>
                    {t("component.accountCombobox.noAccountsFound")}
                  </CommandEmpty>
                  <CommandGroup>
                    {matchingAccounts.map((acc) => (
                      <CommandItem
                        asChild
                        key={acc}
                        value={acc}
                        aria-label={acc}
                      >
                        <Link
                          to="/ledger/$ledgerOwner/$ledgerName/account/$accountName"
                          params={{ ledgerOwner, ledgerName, accountName: acc }}
                          tabIndex={-1}
                          onClick={(event) => {
                            if (!isPlainClick(event)) return;
                            onOpenChange(false);
                            if (isMobile) setOpenMobile(false);
                          }}
                        >
                          <span className="min-w-0 text-start wrap-anywhere">
                            <AccountPath account={acc} />
                          </span>
                        </Link>
                      </CommandItem>
                    ))}
                  </CommandGroup>
                </>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
