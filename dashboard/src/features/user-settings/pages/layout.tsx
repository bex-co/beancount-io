import "../english";
import { BillingStatusBanner } from "@/common/components/billing/billing-status-banner";
import { FailedRenewalBanner } from "@/common/components/billing/failed-renewal-banner";
import { useEffect, useRef } from "react";
import { Outlet, Link, useLocation } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { DashboardBackLink } from "@/common/components/dashboard-back-link";
import { buttonVariants } from "@/common/components/ui/button";
import { cn } from "@/common/lib/utils/utils";
import { useTranslations } from "@/common/hooks/use-translations";
import { useHidesBilling } from "@/common/hooks/use-hides-billing";
// import { SidebarProvider } from "@/components/ui/sidebar";

/**
 * Layout header component for settings
 */
function LayoutHeader() {
  const { t } = useTranslations();
  return (
    <header className="h-16 shrink-0 border-b bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="flex h-full items-center justify-between px-4">
        <div className="flex items-center gap-2">
          <DashboardBackLink
            className={buttonVariants({
              variant: "ghost",
              size: "sm",
              className:
                "text-muted-foreground hover:text-foreground transition-colors",
            })}
          >
            <ArrowLeft className="h-4 w-4 me-2 rtl:rotate-180" />
            <span>{t("common.back")}</span>
          </DashboardBackLink>
        </div>
      </div>
    </header>
  );
}

function revealTab(tab: Element | null | undefined) {
  tab?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

/**
 * Navigation tabs for settings pages
 */
function TopBarNavigation() {
  const { t } = useTranslations();
  const location = useLocation();
  const currentPath = location.pathname;

  const hidesBilling = useHidesBilling();
  const navItems = [
    { label: t("userSettings.general"), path: "/settings/general" },
    // The native app's web view never shows billing.
    ...(hidesBilling
      ? []
      : [{ label: t("userSettings.billing"), path: "/settings/billing" }]),
    { label: t("userSettings.sshKeys"), path: "/settings/ssh-keys" },
    { label: t("userSettings.apiKeys"), path: "/settings/api-keys" },
    { label: t("userSettings.dangerZone"), path: "/settings/danger-zone" },
  ];

  // On a phone the tabs are wider than the screen and the strip scrolls:
  // bring the current tab, and a tab reached by Tab, wholly into view, so
  // Danger Zone is not hidden off its end.
  const strip = useRef<HTMLDivElement>(null);
  useEffect(() => {
    revealTab(strip.current?.querySelector('[aria-current="page"]'));
  }, [currentPath]);

  return (
    <nav className="border-b bg-background">
      <div
        ref={strip}
        onFocus={(event) => revealTab(event.target)}
        className="flex h-12 items-center gap-6 overflow-x-auto px-4 scroll-px-4 md:px-6 md:scroll-px-6"
      >
        {navItems.map((item) => {
          // The router matches routes in any case (#345), so an uppercase
          // spelling of this page still marks its tab current.
          const isActive = currentPath.toLowerCase() === item.path;
          return (
            <Link
              key={item.path}
              to={item.path}
              replace
              aria-current={isActive ? "page" : undefined}
              className={cn(
                // Each label keeps one line; the strip scrolls instead.
                "relative h-full flex shrink-0 items-center whitespace-nowrap text-sm font-medium transition-colors hover:text-foreground",
                isActive ? "text-foreground" : "text-muted-foreground",
              )}
            >
              {item.label}
              {isActive && (
                <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-primary forced-colors:bg-[Highlight]" />
              )}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/**
 * Settings layout component
 * Provides consistent sidebar and header layout for all settings pages
 */
export function SettingsLayout() {
  const { pathname } = useLocation();
  return (
    <div className="flex h-[var(--visual-viewport-height,100vh)] w-full">
      {/* <SettingsSidebar currentPath={location.pathname} /> */}
      {/* min-w-0: no page's content can widen the layout past the screen. */}
      <main className="flex min-w-0 flex-1 flex-col max-w-7xl mx-auto">
        <LayoutHeader />
        <BillingStatusBanner />
        <FailedRenewalBanner
          onBilling={pathname.toLowerCase() === "/settings/billing"}
        />
        <TopBarNavigation />
        {/* Its end scrolls above a toast that stays (ui/sonner.tsx). */}
        <div className="flex-1 overflow-auto p-4 in-data-toast-stays:pb-(--toast-space)! scroll-pb-(--toast-space)">
          <Outlet />
        </div>
      </main>
    </div>
  );
}
