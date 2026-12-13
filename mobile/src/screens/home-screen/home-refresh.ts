/**
 * Home's pull to refresh: shows the RefreshControl spinner while it refetches.
 *
 * `refreshing` tracks only the user's pull. When the add flow's after-save
 * refresh was this handler, `refreshing` turned true on an off-screen scroll
 * view: iOS starts a refresh no pull began by moving the content down by the
 * control's height, and never moves it back. Home came back with a blank band
 * above Net Worth until the user scrolled (w23-routine/351).
 *
 * A save needs no refresh from Home at all: the save's `invalidateLedgerData`
 * re-reads every Home card. The after-save refetch Home used to register ran
 * beside it and sent 11 of Home's reads twice (w23-routine/400).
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
});
