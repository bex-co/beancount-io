import type { useNavigationContainerRef } from "expo-router";

/**
 * The routes a layout gives a `presentation`: drawn over the app, yet part of
 * the stack, so `closeOpenOverlays` does not know them.
 */
export const MODAL_ROUTES = ["transaction-filters", "receipt-capture"];

type Route = {
  name?: string;
  state?: { key?: string; index?: number; routes: Route[] };
};

let navigation: ReturnType<typeof useNavigationContainerRef> | undefined;

/** Called by the link handler, which has the navigation this module needs. */
export function setLinkNavigation(ref: typeof navigation): void {
  navigation = ref;
}

/**
 * Take the modal route showing, and any screen opened from it, out of the
 * stack. Resolves once that has rendered, for Expo Router to open the link's
 * page at `path` afterwards (`app/+native-intent.tsx`).
 *
 * iOS draws every page above a modal route as one more sheet, and Back led to
 * the sheet the link should have closed (w23-routine/475). The wait matters: a
 * navigator whose screens change in the same render as the page it is sent to
 * ignores the page (`useNavigationBuilder`), and the link then opened nothing.
 */
export async function closeModalRoutes(path: string): Promise<void> {
  const container = navigation?.current;
  // The stack a link's page opens in. A guest's example is another one, which
  // the link handler replaces whole.
  let app: Route | undefined = {
    state: container?.getRootState() as Route["state"],
  };
  while (app && app.name !== "(app)") {
    app = app.state?.routes.at(app.state.index ?? -1);
  }
  const stack = app?.state;
  const isModal = ({ name = "" }: Route) => MODAL_ROUTES.includes(name);
  const at = stack?.routes.findIndex(isModal) ?? -1;
  if (!container || !stack || at < 1) return;
  // A link to the modal route showing stays on it, with what the user did there.
  const showing = stack.routes[stack.routes.length - 1];
  if (isModal(showing) && path.split("?")[0].endsWith(`/${showing.name}`)) {
    return;
  }

  const payload = {
    ...stack,
    routes: stack.routes.slice(0, at),
    index: at - 1,
  };
  await new Promise<void>((resolve) => {
    const stop = container.addListener("state", () => {
      stop();
      resolve();
    });
    container.dispatch({ type: "RESET", payload, target: stack.key });
  });
}
