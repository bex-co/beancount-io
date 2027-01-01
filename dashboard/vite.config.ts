import { defineConfig, normalizePath } from "vite";
import { resolve } from "node:path";

import { devtools } from "@tanstack/devtools-vite";
import tsconfigPaths from "vite-tsconfig-paths";

import { tanstackStart } from "@tanstack/react-start/plugin/vite";

import viteReact from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { nitro } from "nitro/vite";

const routesDir = normalizePath(resolve(__dirname, "src/routes"));
const srcDir = normalizePath(resolve(__dirname, "src"));
// Every translation catalog (`…/locales/[…/]xx.ts`), English or not, and the
// helpers that build parts of them.
const translationCatalog =
  /\/locales\/(?:[^/]+\/)*[a-z]{2}\.ts$|\/export-locale\.ts$|-translations\.ts$/;
// What only translators read: an entry's `description`, and the table a helper
// takes the descriptions of all languages from.
const translatorNotes =
  /^[ \t]*description:\s*(?:"(?:[^"\\\r\n]|\\.)*"|'(?:[^'\\\r\n]|\\.)*'),|(?<=^const descriptions\b[^=]*= \{$)[\s\S]*?(?=^\})/gm;
const generatedLazyComponentImport =
  /^import\s*\{\s*lazyRouteComponent\s*\}\s*from\s*["']@tanstack\/react-router["'];?/m;

// https://vite.dev/config/
export default defineConfig({
  plugins: [
    devtools(),
    tsconfigPaths({ projects: ["./tsconfig.json"] }),
    tailwindcss(),
    tanstackStart({
      router: {
        // Loaders split too, so the entry chunk every page downloads stops
        // carrying every route's data code. Intent preloading fetches a
        // loader's chunk on hover or touch, and a matched route's chunk is
        // modulepreloaded with its page (w1/m51). Unit tests (vitest.config.ts)
        // keep loaders inline, where route tests read them.
        codeSplittingOptions: {
          defaultBehavior: [
            ["loader"],
            ["component"],
            ["errorComponent"],
            ["notFoundComponent"],
          ],
        },
      },
    }),
    {
      name: "dashboard:strip-catalog-descriptions",
      apply: "build",
      enforce: "pre",
      transform(code, id) {
        if (
          this.environment.name !== "client" ||
          !id.startsWith(`${srcDir}/`) ||
          !translationCatalog.test(id)
        ) {
          return;
        }
        // The browser reads each message. Descriptions guide translators, and
        // were a third of the English the entry chunk carried (w1/m51).
        // Spaces in their place preserve source-map offsets.
        return {
          code: code.replace(translatorNotes, (note) =>
            note.replace(/[^\r\n]/g, " "),
          ),
          map: null,
        };
      },
    },
    {
      // The router compiler hard-codes this import for client route chunks.
      // Keep its generated importers and let the dashboard own reload recovery.
      name: "dashboard:route-chunk-recovery",
      transform(code, id) {
        if (
          this.environment.name !== "client" ||
          !id.startsWith(`${routesDir}/`) ||
          !generatedLazyComponentImport.test(code)
        ) {
          return;
        }
        return {
          code: code.replace(
            generatedLazyComponentImport,
            'import { lazyRouteComponent } from "@/common/lib/navigation/lazy-route-component";',
          ),
          map: null,
        };
      },
    },
    viteReact(),
    nitro({
      // Global middleware (a routed one fails to register in this nitro build);
      // the handler checks the path itself and is inert unless API_PROXY_URL is set.
      handlers: [
        {
          route: "/**",
          middleware: true,
          handler: "./server/api-gateway-proxy.ts",
        },
        {
          route: "/**",
          middleware: true,
          handler: "./server/public-url.ts",
        },
      ],
      // Static files never reach src/server.ts, which sets this on every
      // response it answers. A rule's headers are only added to a 2xx
      // response, so neither place is enough alone.
      routeRules: {
        "/**": { headers: { "x-content-type-options": "nosniff" } },
      },
      // Radix/sonner/cmdk ship "use client" for Next.js App Router. TanStack
      // Start is plain SSR, not RSC, so the directive Rollup drops while
      // bundling changes nothing at runtime — it only floods the server build
      // log with one line per package.
      //
      // defu gives `rollupConfig` priority over nitro's own onwarn, so this
      // *replaces* rather than wraps it. That means we have to re-suppress
      // nitro's own ignoreWarningCodes here (nitro/dist/_build/common.mjs) or
      // they'd start leaking through.
      rollupConfig: {
        onwarn(warning, defaultHandler) {
          const ignored = new Set([
            "MODULE_LEVEL_DIRECTIVE",
            // nitro's defaults, mirrored:
            "EVAL",
            "CIRCULAR_DEPENDENCY",
            "THIS_IS_UNDEFINED",
            "EMPTY_BUNDLE",
          ]);
          if (ignored.has(warning.code ?? "")) return;
          defaultHandler(warning);
        },
      },
      devProxy: {
        // changeOrigin omitted — preserves Host: localhost:5173 from browser so
        // Koa's app.proxy=true can trust it and oidc-provider builds correct endpoint URLs.
        "/api-gateway/**": {
          target: "http://localhost:4104",
        },
        "/.well-known/**": {
          target: "http://localhost:4104",
        },
      },
    }),
  ],
  resolve: {
    alias: {
      "@": resolve(__dirname, "./src"),
      "@/components": resolve(__dirname, "./src/features/common/components"),
      "@/common": resolve(__dirname, "./src/features/common"),
      "@/lib": resolve(__dirname, "./src/features/common/lib"),
    },
  },
  build: {
    assetsDir: "lgassets",
    // App CSS reaches pages only as src/style.css, linked from routes/__root.tsx
    // (`?url`). A `.css` import anywhere else would land in a file nothing
    // links, so statement-print-css.test.ts bans them.
    cssCodeSplit: false,
    sourcemap: true, // Enable source maps for better error debugging in production
    manifest: true, // Generate .vite/manifest.json for deterministic asset resolution
  },
});
