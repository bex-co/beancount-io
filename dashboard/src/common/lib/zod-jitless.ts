import { z } from "zod";

// Zod compiles object schemas with `new Function` where it can, and finds out
// whether it can by trying once per page. The page's Content-Security-Policy
// allows no eval, so that try is a violation browsers report on every page
// that parses a form or a URL. Parse without compiling, as zod would under the
// enforced policy anyway. It has to run before any schema is built, which is
// why `src/router.tsx` imports this first.
z.config({ jitless: true });
