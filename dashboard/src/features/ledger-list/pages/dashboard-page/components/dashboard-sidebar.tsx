import { useRef, useState } from "react";
import { Link, useHydrated, useNavigate } from "@tanstack/react-router";
import {
  Plus,
  Edit,
  Trash2,
  AlertCircle,
  RefreshCw,
  MoreVertical,
} from "lucide-react";
import { useMutation } from "@apollo/client/react";
import { useAllLedgers } from "@/common/hooks/use-all-ledgers";
import { useQueryRetry } from "@/common/hooks/use-query-retry";
import { useRefreshFailedToast } from "@/common/hooks/use-refresh-failed-toast";
import { Button, buttonVariants } from "@/common/components/ui/button";
import { EmptyState } from "@/common/components/empty-state";
import { LedgerVisibilityIcon } from "@/common/components/ledger-layout/ledger-visibility-icon";
import { cn } from "@/common/lib/utils/utils";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/common/components/ui/tooltip";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
  SidebarMenuSkeleton,
  SidebarRail,
  useSidebar,
} from "@/common/components/ui/sidebar.tsx";
import { SidebarNavigation } from "@/common/components/sidebar-navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/common/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/common/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/common/components/ui/alert-dialog";
import {
  ListLedgersDocument,
  UpdateLedgerDocument,
  DeleteLedgerDocument,
  GetCurrentUserDocument,
  type ListLedgersQuery,
} from "@/graphql/definitions";
import {
  useCreateLedger,
  type CreateLedgerFormValues,
} from "@/features/ledger-list/hooks/use-create-ledger";
import { LedgerForm } from "@/features/ledger-list/components/ledger-form";
import { useLedgerFormDialog } from "@/features/ledger-list/hooks/use-ledger-form-dialog";
import { toast } from "sonner";
import { useApolloCacheClear } from "@/common/hooks/use-apollo-cache";
import { decodeLedgerId } from "@/common/lib/utils/encode";
import { useTranslations } from "@/common/hooks/use-translations";
import { useFormatRelativeTime } from "@/common/hooks/use-date-locale";
import { usePartSeparator } from "@/common/hooks/use-part-separator";
import { useErrorMessage } from "@/common/lib/errors/error-message";
import { restoreFocusOnDialogClose } from "@/common/lib/focus/restore-focus-on-dialog-close";
import { EXACT_PAGE_LINK } from "@/common/lib/navigation/active-options";

type ListLedgerItem = ListLedgersQuery["listLedgers"][number];

interface LedgerItemProps {
  ledger: ListLedgerItem;
  ledgerOwner: string;
  ledgerName: string;
  onEdit: (ledgerId: string, returnFocusTo?: HTMLElement | null) => void;
  onDelete: (ledgerId: string, returnFocusTo?: HTMLElement | null) => void;
}

interface ErrorStateProps {
  message: string;
  retryLabel: string;
  retrying: boolean;
  onRetry: () => void;
}

interface LedgerListDataProps {
  ledgers: ListLedgerItem[];
  onEdit: (ledgerId: string, returnFocusTo?: HTMLElement | null) => void;
  onDelete: (ledgerId: string, returnFocusTo?: HTMLElement | null) => void;
  onCreateLedger: (opener: HTMLButtonElement) => void;
}

/**
 * Truncated text that reveals its full content in a tooltip on hover.
 * The span stays unfocusable on purpose: it lives inside the row link, so a
 * tab stop here would nest focusable content in a link and add two stops per
 * row. Keyboard and screen-reader users get the full text from the link's
 * accessible name instead.
 */
function TruncatedText({
  text,
  className,
  dir,
}: {
  text: string;
  className?: string;
  /** `auto` for a ledger-supplied string, so it truncates at its own end. */
  dir?: "auto";
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span dir={dir} className={cn("truncate", className)}>
          {text}
        </span>
      </TooltipTrigger>
      <TooltipContent side="right">{text}</TooltipContent>
    </Tooltip>
  );
}

/**
 * Ledger item component for sidebar menu
 * Displays ledger name with a visibility badge, plus an owner/meta line.
 * Row navigation and the admin settings dropdown are sibling interactive
 * elements (SidebarMenuAction idiom), never nested. The row is a real link, so
 * ⌘/Ctrl-click and middle-click open the ledger in a new tab (w5/1238).
 */
function LedgerItem({
  ledger,
  ledgerOwner,
  ledgerName,
  onEdit,
  onDelete,
}: LedgerItemProps) {
  const { t } = useTranslations();
  const formatRelativeTime = useFormatRelativeTime();
  const settingsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const displayName = ledgerName || ledger.name;
  const settingsLabel = t("page.dashboard.ledgerSettingsFor", {
    ledger: displayName,
  });
  const meta =
    ledger.description || formatRelativeTime(new Date(ledger.updatedAt));
  // Persian's "، ", not a middle dot that read as its zero `۰` beside the
  // time's digits (w23-routine/391).
  const separator = usePartSeparator();
  const metaLine = ledgerOwner ? `${ledgerOwner}${separator}${meta}` : meta;
  return (
    <SidebarMenuItem data-testid="ledger-item">
      <SidebarMenuButton
        asChild
        className="flex flex-col items-start h-auto py-2 pe-9"
      >
        <Link
          to="/ledger/$ledgerOwner/$ledgerName"
          params={{ ledgerOwner, ledgerName }}
        >
          <div className="flex w-full items-center gap-1.5 min-w-0">
            <LedgerVisibilityIcon isPrivate={ledger.private} />
            <TruncatedText
              dir="auto"
              text={displayName}
              className="block min-w-0 flex-1 text-sm"
            />
          </div>
          <Tooltip>
            <TooltipTrigger asChild>
              <span className="flex w-full min-w-0 items-baseline gap-1 text-xs text-muted-foreground">
                {ledgerOwner && (
                  <span className="shrink-0">
                    <bdi>{ledgerOwner}</bdi>
                    {separator}
                  </span>
                )}
                <span dir="auto" className="min-w-0 truncate">
                  {meta}
                </span>
              </span>
            </TooltipTrigger>
            <TooltipContent side="right">
              <bdi>{metaLine}</bdi>
            </TooltipContent>
          </Tooltip>
        </Link>
      </SidebarMenuButton>
      {ledger.permissions?.admin && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuAction
              ref={settingsTriggerRef}
              aria-label={settingsLabel}
              title={settingsLabel}
              data-testid="ledger-settings-btn"
              className="top-1/2 -translate-y-1/2 peer-data-[size=default]/menu-button:top-1/2 end-2 h-6 w-6"
            >
              <MoreVertical />
            </SidebarMenuAction>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" side="right">
            <DropdownMenuItem
              onClick={() => onEdit(ledger.id, settingsTriggerRef.current)}
            >
              <Edit className="h-4 w-4 mr-2" />
              {t("page.dashboard.editLedger")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={() => onDelete(ledger.id, settingsTriggerRef.current)}
              className="text-destructive focus:text-destructive"
              data-testid="delete-ledger-menu-item"
            >
              <Trash2 className="h-4 w-4 mr-2" />
              {t("page.dashboard.deleteLedger")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </SidebarMenuItem>
  );
}

function SidebarLedgerSkeleton() {
  return (
    <div aria-busy="true">
      <SidebarMenu aria-hidden="true">
        {Array.from({ length: 3 }).map((_, i) => (
          <SidebarMenuSkeleton key={i} index={i} showIcon={false} />
        ))}
      </SidebarMenu>
    </div>
  );
}

/**
 * Error state for sidebar ledger list with retry
 */
function SidebarLedgerError({
  message,
  retryLabel,
  retrying,
  onRetry,
}: ErrorStateProps) {
  return (
    <div className="p-4 text-center">
      <AlertCircle className="h-8 w-8 text-destructive mx-auto mb-2" />
      <p role="status" className="text-sm mb-2 text-muted-foreground">
        {message}
      </p>
      <Button
        onClick={onRetry}
        loading={retrying}
        size="sm"
        variant="outline"
        className="pointer-coarse:min-h-11"
      >
        <RefreshCw className="h-4 w-4 mr-2" />
        {retryLabel}
      </Button>
    </div>
  );
}

/**
 * Ledger list data component
 * Displays the list of ledgers or empty state
 */
function LedgerListData({
  ledgers,
  onEdit,
  onDelete,
  onCreateLedger,
}: LedgerListDataProps) {
  const { t } = useTranslations();
  const hydrated = useHydrated();

  // Empty state
  if (ledgers.length === 0) {
    return (
      <div className="px-2">
        <EmptyState
          iconName="BookOpen"
          title={t("page.dashboard.noLedgersFound")}
          description={t("page.dashboard.noLedgersDescription")}
          action={
            <Button
              onClick={(event) => onCreateLedger(event.currentTarget)}
              disabled={!hydrated}
              size="sm"
              variant="outline"
              data-testid="empty-state-create-ledger-btn"
            >
              <Plus className="h-4 w-4" />
              {t("page.dashboard.createLedger")}
            </Button>
          }
          className="border-0 bg-transparent shadow-none"
        />
      </div>
    );
  }

  // Data state with ledgers
  return (
    <SidebarMenu>
      {ledgers.map((ledger: ListLedgerItem) => {
        const { ledgerOwner, ledgerName } = decodeLedgerId(ledger.id);

        return (
          <LedgerItem
            key={ledger.id}
            ledger={ledger}
            ledgerOwner={ledgerOwner}
            ledgerName={ledgerName}
            onEdit={onEdit}
            onDelete={onDelete}
          />
        );
      })}
    </SidebarMenu>
  );
}

/**
 * Dashboard sidebar component
 * Manages data fetching, mutations, and state
 * Delegates UI rendering to child components
 */
export function DashboardSidebar() {
  const hydrated = useHydrated();
  const navigate = useNavigate();
  const { isMobile, openMobile } = useSidebar();
  const cleanCache = useApolloCacheClear();
  const { t } = useTranslations();
  const formatError = useErrorMessage();
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [editingLedger, setEditingLedger] = useState<ListLedgerItem | null>(
    null,
  );
  const [deletingLedger, setDeletingLedger] = useState<ListLedgerItem | null>(
    null,
  );
  const deleteReturnFocusRef = useRef<HTMLElement | null>(null);
  const editReturnFocusRef = useRef<HTMLElement | null>(null);
  const createReturnFocusRef = useRef<HTMLElement | null>(null);
  const skipEditFocusRestoreRef = useRef(false);
  const skipCreateFocusRestoreRef = useRef(false);
  const createDialog = useLedgerFormDialog(() => setIsCreateDialogOpen(false));
  const editDialog = useLedgerFormDialog(() => setEditingLedger(null));

  const openCreateDialog = (opener: HTMLButtonElement) => {
    createReturnFocusRef.current = opener;
    setIsCreateDialogOpen(true);
  };

  const { data, loadingFirstPage, error, refetch } = useAllLedgers({
    fetchPolicy: "cache-and-network",
  });
  const hasList = data?.listLedgers !== undefined;
  const ledgers = data?.listLedgers ?? [];
  const { failure, retrying, retry } = useQueryRetry(error, refetch);
  // The mobile sheet's modal overlay blocks the toast action outside it.
  const retryInDrawer = isMobile && openMobile;
  useRefreshFailedToast(hasList && !retryInDrawer ? error : undefined, retry);

  const [createLedgerMutation, { loading: createLoading }] = useCreateLedger([
    ListLedgersDocument,
    GetCurrentUserDocument,
  ]);
  const [updateLedgerMutation, { loading: updateLoading }] = useMutation(
    UpdateLedgerDocument,
    {
      refetchQueries: [ListLedgersDocument],
      update: (cache, { data }) => {
        // If ledger ID changed (due to name change), evict old cache entries
        if (data?.updateLedger && editingLedger) {
          const oldId = editingLedger.id;
          const newId = data.updateLedger.id;

          if (oldId !== newId) {
            // Evict all cached queries for the old ledger ID
            cache.evict({ id: `Ledger:${oldId}` });
            cache.gc(); // Garbage collect to remove orphaned entries
          }
        }
      },
    },
  );
  const [deleteLedgerMutation, { loading: deleteLoading }] = useMutation(
    DeleteLedgerDocument,
    {
      refetchQueries: [ListLedgersDocument, GetCurrentUserDocument],
    },
  );

  const handleCreateLedger = async (data: CreateLedgerFormValues) => {
    try {
      const result = await createLedgerMutation(data);
      setIsCreateDialogOpen(false);
      toast.success(t("page.dashboard.ledgerCreatedSuccess"));

      // Navigate to the newly created ledger
      if (result.data?.createLedger) {
        const { ledgerOwner, ledgerName } = decodeLedgerId(
          result.data.createLedger.id,
        );
        skipCreateFocusRestoreRef.current = true;
        void navigate({ to: `/ledger/${ledgerOwner}/${ledgerName}` });
      }
      return true;
    } catch (error) {
      toast.error(formatError(error));
      console.error("Failed to create ledger:", error);
    }
  };

  const handleDeleteLedger = async (ledger: ListLedgerItem) => {
    try {
      await deleteLedgerMutation({ variables: { ledgerId: ledger.id } });
      setDeletingLedger(null);
      cleanCache(); // Clear all cache after mutation completes
      toast.success(t("page.dashboard.ledgerDeletedSuccess"));
    } catch (error) {
      toast.error(formatError(error));
      console.error("Failed to delete ledger:", error);
    }
  };

  const handleEditLedger = (
    ledgerId: string,
    returnFocusTo?: HTMLElement | null,
  ) => {
    const ledger = ledgers.find((l) => l.id === ledgerId);
    if (ledger) {
      editReturnFocusRef.current = returnFocusTo ?? null;
      skipEditFocusRestoreRef.current = false;
      setEditingLedger(ledger);
    }
  };

  const handleSetDeletingLedger = (
    ledgerId: string,
    returnFocusTo?: HTMLElement | null,
  ) => {
    const ledger = ledgers.find((l) => l.id === ledgerId);
    if (ledger) {
      // Remember the opening trigger so the delete dialog can return focus
      // to it on close (Radix can't: the menu item that opened it unmounts).
      deleteReturnFocusRef.current = returnFocusTo ?? null;
      setDeletingLedger(ledger);
    }
  };

  return (
    <>
      <Sidebar>
        <SidebarNavigation label={t("common.dashboardNavigation")}>
          <SidebarHeader className="h-12 md:h-14 shrink-0 border-b bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/60 flex flex-row items-center p-2">
            {/* Logo + "Dashboard" text (clickable) */}
            <Link
              to="/ledger"
              {...EXACT_PAGE_LINK}
              aria-label={t("page.dashboard.goToDashboard")}
              className="flex items-center gap-2 min-w-0 hover:opacity-80 transition-opacity cursor-pointer"
            >
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary text-primary-foreground shrink-0">
                <img
                  src="/lgasset/logo.png"
                  alt=""
                  className="h-8 w-8 rounded"
                />
              </div>
              <span className="font-semibold truncate">
                {t("page.dashboard.dashboard")}
              </span>
            </Link>
          </SidebarHeader>

          <SidebarContent>
            {/* Create Ledger Section */}
            <SidebarGroup className="pb-0">
              <SidebarGroupContent>
                <div className="px-2">
                  <Button
                    onClick={(event) => openCreateDialog(event.currentTarget)}
                    disabled={!hydrated}
                    variant="outline"
                    size="sm"
                    className="w-full justify-start"
                    data-testid="create-ledger-btn"
                  >
                    <Plus className="h-4 w-4" />
                    {t("page.dashboard.createLedger")}
                  </Button>
                </div>
              </SidebarGroupContent>
            </SidebarGroup>
            <SidebarGroup>
              <SidebarGroupLabel>
                {t("page.dashboard.yourLedgers")}
              </SidebarGroupLabel>
              <SidebarGroupContent>
                {!hasList && failure ? (
                  <SidebarLedgerError
                    message={t("page.dashboard.failedToLoadLedgers")}
                    retryLabel={t("page.dashboard.retry")}
                    retrying={retrying}
                    onRetry={retry}
                  />
                ) : !hasList && loadingFirstPage ? (
                  <SidebarLedgerSkeleton />
                ) : (
                  <>
                    {retryInDrawer && failure && (
                      <SidebarLedgerError
                        message={formatError(failure)}
                        retryLabel={t("common.tryAgain")}
                        retrying={retrying}
                        onRetry={retry}
                      />
                    )}
                    <LedgerListData
                      ledgers={ledgers}
                      onEdit={handleEditLedger}
                      onDelete={handleSetDeletingLedger}
                      onCreateLedger={openCreateDialog}
                    />
                  </>
                )}
              </SidebarGroupContent>
            </SidebarGroup>
          </SidebarContent>
        </SidebarNavigation>
        <SidebarRail />
      </Sidebar>

      {/* Create Dialog */}
      <Dialog
        open={isCreateDialogOpen}
        onOpenChange={createDialog.onOpenChange}
      >
        <DialogContent
          data-testid="create-ledger-dialog"
          busy={createDialog.busy}
          onCloseAutoFocus={(event) => {
            if (skipCreateFocusRestoreRef.current) {
              skipCreateFocusRestoreRef.current = false;
              event.preventDefault();
            } else {
              restoreFocusOnDialogClose(event, createReturnFocusRef.current);
            }
            createReturnFocusRef.current = null;
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("page.dashboard.createNewLedger")}</DialogTitle>
            <DialogDescription>
              {t("page.dashboard.createNewLedgerDescription")}
            </DialogDescription>
          </DialogHeader>
          <LedgerForm
            onSubmit={handleCreateLedger}
            isLoading={createLoading}
            {...createDialog.formProps}
          />
          {createDialog.confirmation}
        </DialogContent>
      </Dialog>

      {/* Edit Dialog */}
      <Dialog open={!!editingLedger} onOpenChange={editDialog.onOpenChange}>
        <DialogContent
          busy={editDialog.busy}
          onCloseAutoFocus={(event) => {
            if (skipEditFocusRestoreRef.current) {
              skipEditFocusRestoreRef.current = false;
              event.preventDefault();
            } else {
              restoreFocusOnDialogClose(event, editReturnFocusRef.current);
            }
            editReturnFocusRef.current = null;
          }}
        >
          <DialogHeader>
            <DialogTitle>{t("page.dashboard.editLedgerSettings")}</DialogTitle>
            <DialogDescription>
              {t("page.dashboard.updateLedgerDetails")}
            </DialogDescription>
          </DialogHeader>
          {editingLedger && (
            <LedgerForm
              initialData={{
                name: editingLedger.name,
                description: editingLedger.description || undefined,
                private: editingLedger.private,
              }}
              onSubmit={async (data) => {
                try {
                  const result = await updateLedgerMutation({
                    variables: {
                      ledgerId: editingLedger.id,
                      name: data.name,
                      description: data.description,
                      private: data.private,
                    },
                  });

                  setEditingLedger(null);
                  toast.success(t("page.dashboard.ledgerUpdatedSuccess"));

                  // If ledger ID changed (name was updated) and user is viewing this ledger, redirect
                  if (result.data?.updateLedger) {
                    const newId = result.data.updateLedger.id;
                    if (newId !== editingLedger.id) {
                      // Check if user is currently viewing the edited ledger
                      const { ledgerOwner: oldOwner, ledgerName: oldName } =
                        decodeLedgerId(editingLedger.id);
                      // The router matches routes in any case (#345), so an
                      // uppercase spelling of this ledger's URL counts too.
                      if (
                        window.location.pathname
                          .toLowerCase()
                          .includes(
                            `/ledger/${oldOwner}/${oldName}`.toLowerCase(),
                          )
                      ) {
                        // Navigate to the renamed ledger
                        const { ledgerOwner, ledgerName } =
                          decodeLedgerId(newId);
                        skipEditFocusRestoreRef.current = true;
                        void navigate({
                          to: `/ledger/${ledgerOwner}/${ledgerName}`,
                        });
                      }
                    }
                  }
                  return true;
                } catch (error) {
                  toast.error(formatError(error));
                  console.error("Failed to update ledger:", error);
                }
              }}
              isLoading={updateLoading}
              {...editDialog.formProps}
            />
          )}
          {editDialog.confirmation}
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog
        open={!!deletingLedger}
        onOpenChange={() => setDeletingLedger(null)}
      >
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            const trigger = deleteReturnFocusRef.current;
            deleteReturnFocusRef.current = null;
            if (trigger && document.contains(trigger)) {
              event.preventDefault();
              trigger.focus();
            }
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>
              {t("page.dashboard.deleteLedger")}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {t("page.dashboard.deleteLedgerConfirm", {
                name: deletingLedger?.name || "",
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel
              onClick={() => setDeletingLedger(null)}
              disabled={deleteLoading}
            >
              {t("common.cancel")}
            </AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                // Keep the dialog open (showing the deleting state) until the
                // mutation completes; handleDeleteLedger closes it on success.
                e.preventDefault();
                if (deletingLedger) void handleDeleteLedger(deletingLedger);
              }}
              disabled={deleteLoading}
              data-testid="delete-ledger-confirm-btn"
              className={buttonVariants({ variant: "destructive" })}
            >
              {deleteLoading
                ? t("page.dashboard.deleting")
                : t("common.delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
