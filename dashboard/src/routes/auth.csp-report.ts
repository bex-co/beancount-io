import { createFileRoute } from "@tanstack/react-router";
import { receiveCspReport } from "@/common/lib/http/csp-report";

// Server-only: browsers post the page policy's violation reports here
// (CSP_REPORT_PATH in content-security-policy.ts).
export const Route = createFileRoute("/auth/csp-report")({
  server: {
    handlers: {
      ANY: ({ request }) => receiveCspReport(request),
    },
  },
});
