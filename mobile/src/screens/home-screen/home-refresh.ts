/**
 * Home's two refreshes: a pull, which shows the RefreshControl spinner while
 * it refetches, and the add flow's after-save callback, which only refetches.
 *
 * The add flow runs its callback while the form still covers Home. When that
 * callback was the pull handler, `refreshing` turned true on an off-screen
 * scroll view: iOS starts a refresh no pull began by moving the content down
 * by the control's height, and never moves it back. Home came back with a
 * blank band above Net Worth until the user scrolled (w23-routine/351).
 * `refreshing` tracks only the user's pull.
 */
export const homeRefresh = ({
  setRefreshing,
  refetchAll,
}: {
  setRefreshing: (refreshing: boolean) => void;
  refetchAll: () => Promise<void>;
}) => ({
  onPull: async (): Promise<void> => {
    setRefreshing(true);
    try {
      await refetchAll();
    } finally {
      setRefreshing(false);
    }
  },
  afterAdd: refetchAll,
});
