/**
 * Loads the real Edit Transaction, or the transaction detail behind it, without
 * a device; see `editor-harness.ts`. A test names the modules it varies.
 */
import path from "path";
import {
  SRC,
  editorLockModules,
  load,
  react,
  stub,
} from "../../../../components/code-editor/__tests__/fixtures/editor-harness";
import { createEntrySourceWrite } from "../../../../common/entry-source-write";
import * as errorCodes from "../../../../common/graphql-error-codes";

const same = { t: (key: string) => key };
const router = {};
const isHere = () => true;

/** An alert the screen raised, with its buttons. */
export type RaisedAlert = { title: string; message?: string; buttons: any[] };

export function loadScreen(
  name: "edit-transaction-screen" | "transaction-detail-screen",
  onAlert: (alert: RaisedAlert) => void,
  modules: Record<string, unknown>,
): any {
  const folder = path.join(SRC, "screens", name);
  return load(
    path.join(folder, `${name}.tsx`),
    {
      react,
      "react-native": {
        Alert: {
          alert: (title: string, message?: string, buttons: any[] = []) =>
            onAlert({ title, message, buttons }),
        },
        Platform: { OS: "ios" },
        StyleSheet: { create: (styles: unknown) => styles },
        Pressable: "Pressable",
        ScrollView: "ScrollView",
        Text: "Text",
        View: "View",
        useWindowDimensions: () => ({ fontScale: 1 }),
      },
      "expo-router": {
        Stack: { Screen: "Stack.Screen" },
        useRouter: () => router,
      },
      "@/common/entry-source-write": {
        useEntrySourceWrite: () =>
          react.useRef(createEntrySourceWrite()).current,
      },
      "@/common/graphql-error-codes": errorCodes,
      "@/common/hooks/use-is-here": { useIsHere: () => isHere },
      "@/common/hooks/use-translations": { useTranslations: () => same },
      "@/common/hooks/use-route-params": {
        useRouteParams: () => ({
          entryHash: "e1",
          entry_hash: "e1",
          ledgerId: "alice/books",
        }),
      },
      "@/common/route-ledger": { bindRouteLedger: () => ({ status: "bound" }) },
      "@/common/hooks/use-ledger-access": {
        useLedgerAccess: () => ({ canWrite: true }),
      },
      "@/common/theme": {
        fontSizes: {},
        headerActionStyle: () => ({}),
        space: { sm: 8 },
        useTheme: () => ({ colorTheme: { editor: { dark: false } } }),
      },
      "@/common/theme/spacing": { iconActionSize: 44 },
      "@/components/keyboard-accessory-bar/use-keyboard-height": {
        useKeyboardHeight: () => 0,
      },
      "@/components/code-editor/code-editor": {
        __esModule: true,
        default: "CodeEditor",
      },
      ...editorLockModules,
      "@/components/route-ledger-unavailable": {
        RouteLedgerUnavailable: "RouteLedgerUnavailable",
      },
      ...modules,
    },
    // The screens' plain rules as they are, the rest of their imports stubbed.
    (id) =>
      /^\.\/(selectors\/|editor-wording|relocate-entry|reload-outcome|save-)/.test(
        id,
      )
        ? require(path.join(folder, id))
        : /^@\/(components\/code-editor|screens\/transaction-detail-screen\/selectors)\//.test(
              id,
            )
          ? require(path.join(SRC, id.slice(2)))
          : stub,
  );
}
