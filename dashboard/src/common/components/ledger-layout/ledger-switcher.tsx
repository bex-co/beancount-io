import React, { Suspense, useState } from "react";
import {
  useHydrated,
  useNavigate,
  useLocation,
  Link,
} from "@tanstack/react-router";
import { EXACT_PAGE_LINK } from "@/common/lib/navigation/active-options";
import { isPlainClick } from "@/common/lib/navigation/is-plain-click";
import { ChevronsUpDown, Check, Plus, LayoutGrid, User } from "lucide-react";
import { useAllLedgers } from "@/common/hooks/use-all-ledgers";
import {
  ListLedgersDocument,
  GetCurrentUserDocument,
} from "@/graphql/definitions";
import {
  useCreateLedger,
  type CreateLedgerFormValues,
} from "@/features/ledger-list/hooks/use-create-ledger";
import { useLedgerFormDialog } from "@/features/ledger-list/hooks/use-ledger-form-dialog";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/common/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/common/components/ui/command";
import { Button } from "@/common/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import { Skeleton } from "@/common/components/ui/skeleton";
import { ErrorBoundary } from "@/common/components/error-boundary";
import { RouteChunkError } from "@/common/root-route/route-chunk-error";
import { lazyComponent } from "@/common/lib/lazy-component";
import { LedgerVisibilityIcon } from "./ledger-visibility-icon";
import { toast } from "sonner";
import { cn } from "@/common/lib/utils/utils";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { decodeLedgerId, parseLedgerFullName } from "@/common/lib/utils/encode";
import { groupLedgersByOwner } from "@/common/lib/utils/ledger-utils";
import { useTranslations } from "@/common/hooks/use-translations";
import {
  getErrorMessageKey,
  useErrorMessage,
} from "@/common/lib/errors/error-message";
import { Authenticated } from "../authenticated";
import { useReactNativeContext } from "@/common/providers/react-native-bridge-provider";
import { useSidebar } from "@/common/components/ui/sidebar";

// The create form and its validation (react-hook-form, zod) only serve a
// click, so they load when the switcher opens rather than with every ledger
// page (w1/m51).
const ledgerForm = lazyComponent(
  () => import("@/features/ledger-list/components/ledger-form"),
  (module) => module.LedgerForm,
);
const LedgerForm = ledgerForm.Component;

/**
 * The 32px mark in its own small files: the 256px logo.png (22 KB, kept for
 * social cards) shared a phone's bandwidth with the scripts the page needs
 * before it can respond (w1/m51).
 */
function LedgerLogo() {
  return (
    <img
      src="/lgasset/logo-64.png"
      srcSet="/lgasset/logo-64.png 2x, /lgasset/logo-96.png 3x"
      alt=""
      className="size-full rounded"
    />
  );
}

interface LedgerSwitcherProps {
  currentLedgerId: string;
  currentLedgerName: string;
  currentLedgerFullName?: string;
}

interface LedgerSwitcherButtonContentProps {
  currentLedgerFullName: string;
  showSelectIcon?: boolean;
}

const ledgerLogoSize = "size-8 rail:size-[32px] pointer-coarse:rail:size-8";

/**
 * Button content component for ledger switcher trigger
 * Displays ledger logo, name, and chevron icon
 */
function LedgerSwitcherButtonContent({
  currentLedgerFullName,
  showSelectIcon = true,
}: LedgerSwitcherButtonContentProps) {
  const { owner, repo } = parseLedgerFullName(currentLedgerFullName);

  return (
    <div className="w-full flex items-center justify-between gap-2 min-w-0 rail:justify-center">
      <div className="flex items-center gap-2 min-w-0">
        <div
          className={cn(
            "flex items-center justify-center rounded-lg bg-primary text-primary-foreground shrink-0",
            ledgerLogoSize,
          )}
        >
          <LedgerLogo />
        </div>
        <div className="flex flex-col items-start min-w-0 rail:hidden">
          <Link
            to="/ledger/$username"
            params={{ username: owner ?? "" }}
            className="flex min-h-6 items-center text-xs text-muted-foreground truncate hover:text-foreground transition-colors"
            {...EXACT_PAGE_LINK}
          >
            <span dir="auto" translate="no" className="truncate">
              {owner ?? ""}
            </span>
          </Link>
          <span
            dir="auto"
            translate="no"
            className="text-sm font-medium truncate"
          >
            {repo || currentLedgerFullName}
          </span>
        </div>
      </div>
      {showSelectIcon && (
        <ChevronsUpDown className="ms-auto h-4 w-4 shrink-0 opacity-50 rail:hidden" />
      )}
    </div>
  );
}

/**
 * Ledger switcher dropdown component
 * Displays current ledger and allows switching between ledgers or creating new ones
 */
function LedgerAuthenticatedSwitcher({
  currentLedgerId,
  currentLedgerName,
  currentLedgerFullName,
}: LedgerSwitcherProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();
  const formatError = useErrorMessage();
  const navigate = useNavigate();
  const location = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  const [open, setOpen] = useState(false);
  const [isSearching, setIsSearching] = useState(false);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const switcherTriggerRef = React.useRef<HTMLButtonElement>(null);
  const skipCreateFocusRestoreRef = React.useRef(false);
  const createDialog = useLedgerFormDialog(() => setIsCreateDialogOpen(false));

  const closeMobileDrawer = () => {
    if (isMobile) {
      setOpenMobile(false);
    }
  };

  // Derive fullName from ledgerId if not provided
  const fullName =
    currentLedgerFullName ||
    decodeLedgerId(currentLedgerId).ledgerOwner + "/" + currentLedgerName;

  const { data, loading, error, pageError, refetch } = useAllLedgers({
    skip: !open,
    fetchPolicy: "cache-and-network",
  });
  // A failed read with nothing cached is not "no ledgers" (w4/275); cached
  // ledgers stay listed if only a refresh fails.
  const readFailed = !loading && Boolean(pageError || (error && !data));
  const searchRef = React.useRef<HTMLInputElement>(null);
  const [createLedgerMutation, { loading: createLoading }] = useCreateLedger([
    ListLedgersDocument,
    GetCurrentUserDocument,
  ]);

  const ledgers = data?.listLedgers || [];
  const groupedLedgers = groupLedgersByOwner(ledgers);
  // Sort alphabetically by owner for consistent display
  const sortedGroups = Array.from(groupedLedgers.entries()).sort((a, b) =>
    a[0].localeCompare(b[0]),
  );

  // Case-insensitive, as the router's own matching is (#345): an uppercase
  // URL is on the same page. Only the tests fold case; the destination
  // keeps the page path as addressed.
  const pagePath =
    location.pathname.match(/^\/ledger\/[^/]+\/[^/]+(.*)$/i)?.[1] ?? "";
  const foldedPagePath = pagePath.toLowerCase();
  const fileSelection =
    /^\/files\/(?:blob|tree|new|upload|content|create)(?:\/|$)/i.test(pagePath);

  // Detail references belong to the current ledger. Open the destination's
  // list or Files root in their place.
  let destination = pagePath;
  if (fileSelection) destination = "/files/tree/main";
  else if (foldedPagePath.startsWith("/account/")) destination = "/accounts";
  else if (foldedPagePath.startsWith("/entry/")) destination = "/journal";
  else if (/^\/(?:commit|pull)\//i.test(pagePath)) destination = "/commits";

  // Clear filters and positions scoped to the current ledger, and keep
  // display preferences and the reader's BQL query.
  const searchForOtherLedger = (prev: Record<string, unknown>) => ({
    ...prev,
    account: undefined,
    filter: undefined,
    time: undefined,
    offset: undefined,
    search: undefined,
    month: undefined,
    ...(fileSelection && {
      path: undefined,
      type: undefined,
      editMode: undefined,
      lineNumber: undefined,
      dirPath: undefined,
    }),
  });

  const closeAfterLink = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) return;
    setOpen(false);
    closeMobileDrawer();
  };

  const handleCreateLedger = async (data: CreateLedgerFormValues) => {
    try {
      const result = await createLedgerMutation(data);
      const newLedgerId = result.data?.createLedger?.id;
      skipCreateFocusRestoreRef.current = Boolean(newLedgerId);
      setIsCreateDialogOpen(false);
      setOpen(false);
      closeMobileDrawer();
      toast.success(t("page.dashboard.ledgerCreatedSuccess"));

      // Navigate to the new ledger
      if (newLedgerId) {
        const { ledgerOwner, ledgerName } = decodeLedgerId(newLedgerId);
        void navigate({
          to: `/ledger/${ledgerOwner}/${ledgerName}`,
        });
      }
      return true;
    } catch (error) {
      toast.error(formatError(error));
      console.error("Failed to create ledger:", error);
    }
  };

  const { owner, repo } = parseLedgerFullName(fullName);

  return (
    <>
      <div className="w-full flex items-center gap-2 min-w-0 rail:justify-center">
        {/* Part 1: Logo - Link to /ledger */}
        <Link
          to="/ledger"
          aria-label={t("page.dashboard.goToDashboard")}
          className="shrink-0 cursor-pointer"
          {...EXACT_PAGE_LINK}
        >
          <div
            className={cn(
              "flex items-center justify-center rounded-lg bg-primary text-primary-foreground hover:opacity-80 transition-opacity",
              ledgerLogoSize,
            )}
          >
            <LedgerLogo />
          </div>
        </Link>

        {/* Parts 2 & 3: Owner link and Repo popover trigger.
            Hidden when the sidebar is collapsed to the icon rail. */}
        <div className="flex flex-col justify-center min-w-0 flex-1 rail:hidden">
          {owner && (
            <Link
              to="/ledger/$username"
              params={{ username: owner }}
              className="flex min-h-6 items-center text-xs text-muted-foreground truncate hover:text-foreground transition-colors"
              {...EXACT_PAGE_LINK}
            >
              <span dir="auto" translate="no" className="truncate">
                {owner}
              </span>
            </Link>
          )}
          <Popover
            open={open}
            onOpenChange={(nextOpen) => {
              setIsSearching(false);
              setOpen(nextOpen);
              // Ready by the time Create Ledger is chosen.
              if (nextOpen) void ledgerForm.load().catch(() => {});
            }}
          >
            <PopoverTrigger asChild>
              <Button
                ref={switcherTriggerRef}
                variant="ghost"
                role="combobox"
                disabled={!hydrated}
                aria-expanded={open}
                aria-label={t("page.dashboard.switchLedgerFrom", {
                  ledger: repo || fullName,
                })}
                className="justify-start min-w-0 min-h-6 px-0 py-0 h-auto has-[>svg]:px-0 hover:bg-transparent"
              >
                <span
                  dir="auto"
                  translate="no"
                  className="text-sm font-medium truncate"
                >
                  {repo || fullName}
                </span>
                <ChevronsUpDown className="ms-auto h-4 w-4 shrink-0 opacity-50" />
              </Button>
            </PopoverTrigger>
            <PopoverContent
              className="w-[300px] p-0"
              align="start"
              aria-label={t("page.dashboard.selectLedger")}
            >
              <Command
                label={t("page.dashboard.searchLedgers")}
                className="max-h-[min(340px,var(--radix-popover-content-available-height))] [&_[cmdk-input-wrapper]]:shrink-0"
              >
                <CommandInput
                  ref={searchRef}
                  placeholder={t("page.dashboard.searchLedgers")}
                  onValueChange={(value) => setIsSearching(value.length > 0)}
                />
                <CommandList
                  label={t("page.dashboard.ledgerList")}
                  className="min-h-0 flex-1"
                >
                  {readFailed ? (
                    <div className="flex flex-col items-center gap-2 px-3 py-6 text-center">
                      <p role="alert" className="text-sm text-muted-foreground">
                        {t(getErrorMessageKey(error))}
                      </p>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          // The loading view replaces this button; keep the
                          // keyboard in the picker (as Go to Account does).
                          searchRef.current?.focus();
                          void refetch().catch(() => undefined);
                        }}
                        onKeyDown={(event) => {
                          // cmdk cancels every Enter reaching its root; let
                          // the button's own activation run, once.
                          if (event.key === "Enter") event.stopPropagation();
                        }}
                      >
                        {t("common.tryAgain")}
                      </Button>
                    </div>
                  ) : (
                    <CommandEmpty>
                      {loading
                        ? t("page.dashboard.loadingLedgers")
                        : t("page.dashboard.noLedgersFound")}
                    </CommandEmpty>
                  )}

                  {sortedGroups.map(([owner, ownedLedgers], groupIndex) => (
                    <React.Fragment key={owner}>
                      <CommandGroup>
                        {/* Owner-level item - clickable, navigates to account page */}
                        <CommandItem
                          asChild
                          value={owner}
                          className="font-semibold"
                          aria-label={t("page.dashboard.goToAccount", {
                            owner,
                          })}
                        >
                          <Link
                            to="/ledger/$username"
                            params={{ username: owner }}
                            tabIndex={-1}
                            onClick={closeAfterLink}
                            {...EXACT_PAGE_LINK}
                          >
                            <User className="mr-2 h-4 w-4" />
                            <span translate="no">{owner}</span>
                          </Link>
                        </CommandItem>

                        {/* Repository items under this owner - indented */}
                        {ownedLedgers.map((ledger) => {
                          const { repo } = parseLedgerFullName(ledger.fullName);
                          const name = repo || ledger.name;
                          const { ledgerOwner, ledgerName } = decodeLedgerId(
                            ledger.id,
                          );
                          const current = currentLedgerId === ledger.id;
                          return (
                            <CommandItem
                              asChild
                              key={ledger.id}
                              value={`${ledger.fullName} ${ledger.name}`}
                              className="pl-6"
                              aria-label={
                                isSearching
                                  ? [
                                      name,
                                      owner,
                                      t(
                                        ledger.private
                                          ? "page.dashboard.private"
                                          : "page.dashboard.public",
                                      ),
                                    ].join(", ")
                                  : undefined
                              }
                              // cmdk uses aria-selected for the keyboard highlight.
                              aria-current={current ? "true" : undefined}
                            >
                              <Link
                                to={
                                  current
                                    ? location.pathname
                                    : `/ledger/${encodeURIComponent(ledgerOwner)}/${encodeURIComponent(ledgerName)}${destination}`
                                }
                                search={current || searchForOtherLedger}
                                hash={current ? true : undefined}
                                tabIndex={-1}
                                onClick={(event) => {
                                  closeAfterLink(event);
                                  if (current && isPlainClick(event))
                                    event.preventDefault();
                                }}
                                {...EXACT_PAGE_LINK}
                              >
                                <Check
                                  className={cn(
                                    "mr-2 h-4 w-4",
                                    current ? "opacity-100" : "opacity-0",
                                  )}
                                />
                                <span className="min-w-0 flex-1">
                                  <span
                                    dir="auto"
                                    translate="no"
                                    className="block w-fit max-w-full truncate"
                                  >
                                    {name}
                                  </span>
                                  {isSearching && (
                                    <span
                                      dir="auto"
                                      translate="no"
                                      className="block w-fit max-w-full truncate text-xs text-muted-foreground"
                                    >
                                      {owner}
                                    </span>
                                  )}
                                </span>
                                <LedgerVisibilityIcon
                                  isPrivate={ledger.private}
                                  className="ml-auto"
                                />
                              </Link>
                            </CommandItem>
                          );
                        })}
                      </CommandGroup>

                      {/* Separator between owner groups (not after last) */}
                      {groupIndex < sortedGroups.length - 1 && (
                        <CommandSeparator />
                      )}
                    </React.Fragment>
                  ))}
                </CommandList>

                {/* Keep global actions outside cmdk's scrollable list sizer. */}
                <div
                  className="shrink-0 border-t bg-popover p-1"
                  onKeyDown={(event) => {
                    // Let the focused control activate before cmdk handles Enter.
                    if (event.key === "Enter") event.stopPropagation();
                  }}
                >
                  <Button
                    type="button"
                    variant="ghost"
                    className="h-auto w-full justify-start rounded-sm px-2 py-1.5 text-sm font-normal"
                    onClick={() => {
                      setOpen(false);
                      setIsCreateDialogOpen(true);
                    }}
                  >
                    <Plus className="mr-2 h-4 w-4" />
                    {t("page.dashboard.createLedger")}
                  </Button>
                  <Button
                    asChild
                    variant="ghost"
                    className="h-auto w-full justify-start rounded-sm px-2 py-1.5 text-sm font-normal"
                  >
                    <Link
                      to="/ledger"
                      onClick={closeAfterLink}
                      {...EXACT_PAGE_LINK}
                    >
                      <LayoutGrid className="mr-2 h-4 w-4" />
                      {t("page.dashboard.manageLedgers")}
                    </Link>
                  </Button>
                </div>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      </div>

      {/* Create Ledger Dialog */}
      <Dialog
        open={isCreateDialogOpen}
        onOpenChange={createDialog.onOpenChange}
      >
        <DialogContent
          busy={createDialog.busy}
          onCloseAutoFocus={(event) => {
            if (skipCreateFocusRestoreRef.current) {
              skipCreateFocusRestoreRef.current = false;
              event.preventDefault();
            } else {
              restoreFocusOnDialogClose(event, switcherTriggerRef.current);
            }
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("page.dashboard.createNewLedger")}</DialogTitle>
            <DialogDescription>
              {t("page.dashboard.createNewLedgerDescription")}
            </DialogDescription>
          </DialogHeader>
          <ErrorBoundary fallback={<RouteChunkError />}>
            <Suspense fallback={<Skeleton className="h-64 w-full" />}>
              <LedgerForm
                onSubmit={handleCreateLedger}
                isLoading={createLoading}
                {...createDialog.formProps}
              />
            </Suspense>
          </ErrorBoundary>
          {createDialog.confirmation}
        </DialogContent>
      </Dialog>
    </>
  );
}

export function LedgerSwitcher({
  currentLedgerId,
  currentLedgerName,
  currentLedgerFullName,
}: LedgerSwitcherProps) {
  // Derive fullName from ledgerId if not provided
  const fullName =
    currentLedgerFullName ||
    decodeLedgerId(currentLedgerId).ledgerOwner + "/" + currentLedgerName;

  const { isReactNative } = useReactNativeContext();
  if (isReactNative) {
    return (
      <LedgerSwitcherButtonContent
        currentLedgerFullName={fullName}
        showSelectIcon={false}
      />
    );
  }
  return (
    <Authenticated
      fallback={
        <LedgerSwitcherButtonContent
          currentLedgerFullName={fullName}
          showSelectIcon={false}
        />
      }
    >
      <LedgerAuthenticatedSwitcher
        currentLedgerId={currentLedgerId}
        currentLedgerName={currentLedgerName}
        currentLedgerFullName={fullName}
      />
    </Authenticated>
  );
}
