import { HeadContent, Scripts, useRouter } from "@tanstack/react-router";
import { ThemeScript } from "@/common/components/document/theme-script";
import { GoogleAnalytics } from "@/common/analytics";
import { useTranslation } from "react-i18next";

export function ShellComponent({
  children,
}: {
  children: React.ReactNode;
}): React.ReactNode {
  const { i18n } = useTranslation();
  // The request's nonce on the server; in the browser, the one the router
  // read back from the page. A script without it would not run once the
  // Content-Security-Policy is enforced (src/common/lib/http/content-security-policy.ts).
  const nonce = useRouter().options.ssr?.nonce;
  return (
    // i18next already knows which languages read right-to-left, so the
    // document declares its direction beside its language from the first
    // server render — not after hydration, which would reflow the page under
    // the reader.
    <html lang={i18n.language} dir={i18n.dir()} suppressHydrationWarning>
      <head>
        <ThemeScript nonce={nonce} />
        {/* GoogleAnalytics self-gates on a configured measurement ID */}
        <GoogleAnalytics nonce={nonce} />
        <HeadContent />
      </head>
      <body className="font-sans antialiased [overflow-wrap:anywhere] selection:bg-[rgba(79,184,178,0.24)]">
        {children}
        <Scripts />
      </body>
    </html>
  );
}
