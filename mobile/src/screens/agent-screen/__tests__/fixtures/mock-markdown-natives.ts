/**
 * Stand-in for the native modules `react-native-marked` requires:
 * `react-native`, `react-native-svg`, `react-native-reanimated-table` and
 * `@jsamr/react-native-li`. Only what the lexer, parser and renderer touch is
 * modelled. Host components are their names, so a test can read the element
 * tree the library builds; nothing is mounted, so nothing native runs.
 *
 * `Linking.openURL` records its argument, so a test can press a link and see
 * where it goes.
 */
export const Text = "Text";
export const View = "View";
export const ScrollView = "ScrollView";
export const TouchableHighlight = "TouchableHighlight";

export const Dimensions = {
  get: () => ({ width: 390, height: 844, scale: 3, fontScale: 1 }),
};

type Style = Record<string, unknown> | undefined | null | false;

export const StyleSheet = {
  create: <T>(styles: T): T => styles,
  flatten: (styles: Style | Style[]): Record<string, unknown> =>
    Object.assign({}, ...[styles].flat().filter(Boolean)),
};

export const opened: string[] = [];

export const Linking = {
  openURL: (url: string): Promise<void> => {
    opened.push(url);
    return Promise.resolve();
  },
};
