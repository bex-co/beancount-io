import { StyleSheet } from "react-native";
import { space } from "@/common/theme";
import { PILL_SLOP_V } from "@/components/time-range-pills";

/**
 * Top gutter for the Reports body. `DashboardCard` only carries a bottom
 * margin, so without this the first card sits flush against the range pills.
 * The pills' row already ends in the band that takes their taps, so the gutter
 * is 16 pt from the pills' drawing less that band (w23-routine/418).
 */
export const reportScrollStyles = StyleSheet.create({
  content: {
    paddingTop: space.lg - PILL_SLOP_V,
  },
});
