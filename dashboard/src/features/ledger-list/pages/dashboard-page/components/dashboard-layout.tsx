import { BillingStatusBanner } from "@/common/components/billing/billing-status-banner";
import { FailedRenewalBanner } from "@/common/components/billing/failed-renewal-banner";
import {
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/common/components/ui/sidebar.tsx";
import { SIDEBAR_ROW_DIRECTION } from "@/common/components/ui/sidebar-row";
import { Authenticated } from "@/common/components/authenticated";
import { cn } from "@/common/lib/utils/utils";
import { SkipToContentLink } from "@/common/components/skip-to-content";
import { MAIN_CONTENT_ID } from "@/common/lib/main-content";
import { UserNav } from "@/common/components/user-nav.tsx";
import { DashboardSidebar } from "./dashboard-sidebar";

/**
 * Header component for dashboard page
 */
function DashboardHeader() {
  const { state, isMobile, openMobile } = useSidebar();

  // Only show trigger when sidebar is hidden
  const showTrigger = isMobile ? !openMobile : state === "collapsed";

  return (
    <header className="sticky top-0 z-50 h-12 md:h-14 shrink-0 border-b bg-background/95 backdrop-blur supports-backdrop-filter:bg-background/60">
      <div className="flex h-full items-center justify-between px-4 md:px-6">
        <div className="flex items-center gap-3">
          {showTrigger && (
            <SidebarTrigger className="-ml-1 pointer-coarse:size-11" />
          )}
        </div>
        <Authenticated>
          <UserNav />
        </Authenticated>
      </div>
    </header>
  );
}

/**
 * Dashboard layout component
 * Provides consistent sidebar and header layout for the dashboard page
 */
export function DashboardLayout({ children }: { children?: React.ReactNode }) {
  return (
    <SidebarProvider>
      <div
        className={cn(
          "flex h-(--visual-viewport-height,100vh) w-full",
          SIDEBAR_ROW_DIRECTION,
        )}
      >
        <SkipToContentLink />
        <DashboardSidebar />
        <main className="flex flex-1 flex-col min-w-0 w-full">
          <DashboardHeader />
          <BillingStatusBanner />
          <FailedRenewalBanner />
          <div
            id={MAIN_CONTENT_ID}
            tabIndex={-1}
            data-scroll-restoration-id="ledger-content"
            // Its end scrolls above a toast that stays (ui/sonner.tsx).
            className="flex-1 overflow-auto p-4 outline-none md:p-6 in-data-toast-stays:pb-(--toast-space)! scroll-pb-(--toast-space)"
          >
            {children}
          </div>
        </main>
      </div>
    </SidebarProvider>
  );
}
