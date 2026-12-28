import { type RefObject, useState } from "react";
import {
  FlatList,
  type FlatListProps,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { rowMinHeight } from "@/common/theme";

/**
 * One folder's list in Files. Key it by ledger and folder: a listing read
 * before shows with no skeleton between, so one list for them all opened at the
 * offset of the ledger (w23-routine/434) or folder (w23-routine/523) before it.
 * A folder opens at its top, and the parent gone back to where it was left,
 * which `places` holds under `placeKey`.
 */
export function FolderList<Entry>({
  listRef,
  places,
  placeKey,
  contentContainerStyle,
  ...list
}: FlatListProps<Entry> & {
  listRef: RefObject<FlatList<Entry> | null>;
  places: Map<string, number>;
  placeKey: string;
}): JSX.Element {
  const { height } = useWindowDimensions();
  const { bottom } = useSafeAreaInsets();
  // Read once: a later offset would scroll the list on screen.
  const [startY] = useState(() => places.get(placeKey) ?? 0);
  const [laidOut, setLaidOut] = useState(false);

  return (
    <FlatList
      {...list}
      ref={listRef}
      contentOffset={{ x: 0, y: startY }}
      onScroll={({ nativeEvent }) =>
        places.set(placeKey, Math.max(0, nativeEvent.contentOffset.y))
      }
      // Every row down to the end of the screen in the first frame, however
      // high they are: none is lower than this.
      initialNumToRender={Math.ceil((startY + height) / rowMinHeight)}
      // iOS insets a list for the tab bar only after its first layout, which
      // cuts the offset to fit a list without the inset: one left at its end
      // came back with its last rows behind the bar.
      contentInset={{ bottom: laidOut ? 0 : bottom }}
      onLayout={() => setLaidOut(true)}
      // A short list fills the screen down to the tab bar, so that a pull works
      // below its rows. Filled to the edge, it could stay scrolled by the
      // inset, with its first files out of view.
      contentContainerStyle={[contentContainerStyle, { marginBottom: bottom }]}
    />
  );
}
