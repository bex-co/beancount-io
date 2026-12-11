/**
 * The real `react`, except that `useMemo` and `useRef` come from
 * `mock-react-hooks`, so a hook built on them can run outside a render.
 *
 * `mock-react-hooks` alone cannot stand in for `react` when the module under
 * test also needs React as it loads: `react-native-marked` calls `memo` and
 * `createContext` at import time and builds its elements with the real JSX
 * runtime. Intercept `react` to this file; it reaches the real package by file
 * path, which the interception does not match.
 */
import path from "path";

import {
  useMemo,
  useRef,
} from "../../../../common/__tests__/fixtures/mock-react-hooks";

const react = require(
  path.join(path.dirname(require.resolve("react/package.json")), "index.js"),
);

module.exports = { ...react, useMemo, useRef };
