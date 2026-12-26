import React, { useState } from "react";
import { useReactiveVar } from "@apollo/client";
import { Image, StyleSheet, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { useTheme, withAlpha } from "@/common/theme";
import { getAccountRoot, type RootNames } from "@/common/account-root";
import { useLedgerRootNames } from "@/common/hooks/use-ledger-root-names";
import { useOperatingCurrency } from "@/common/hooks/use-operating-currency";
import {
  resolveBrandDomain,
  buildLogoUrl,
  logoProxyForServer,
} from "@/common/brand-matcher";
import { serverUrlOverrideVar } from "@/common/vars/server-url";
import { defaultRuntimeServerUrl } from "@/common/server-url";
import {
  PostingLite,
  TRANSFER,
  TRANSFER_GLYPH,
  matchCategory,
  pickPrimaryAccount,
} from "@/common/tx-category";
import { config } from "@/config";
import { getRootIcon, TINT_ALPHA, type RootIcon } from "./root-icon";

const SIZE = 40;
const GAP = 12;
/** Width a row's icon takes, its gap included: where the row's text starts. */
export const ROW_ICON_SPACE = SIZE + GAP;
const RADIUS = 12;
const GLYPH_SIZE = 20;
// Brand logos are inset on a neutral chip and given their own rounded corners so
// every tile reads as the same rounded square — full-bleed app-icons (Amazon),
// circular marks (Starbucks) and the glyph fallback alike. The chip must be
// non-white: it frames logos whose own background is white/transparent so they
// never read as a floating circle (white-on-white would hide the frame).
const LOGO_SIZE = 30;
const LOGO_RADIUS = 8;

type GlyphName = keyof typeof Ionicons.glyphMap;

const styles = StyleSheet.create({
  container: {
    width: SIZE,
    height: SIZE,
    borderRadius: RADIUS,
    alignItems: "center",
    justifyContent: "center",
    overflow: "hidden",
    marginEnd: GAP,
    flexShrink: 0,
  },
  // The chip's background + hairline border are set inline from the theme so
  // they adapt to light/dark; the inset logo sits centered on top.
  logoChip: {
    borderWidth: StyleSheet.hairlineWidth,
  },
  logo: {
    width: LOGO_SIZE,
    height: LOGO_SIZE,
    borderRadius: LOGO_RADIUS,
  },
});

/**
 * Resolve the glyph + tone for a row from its primary account. Colour always
 * follows the primary account's root (so a paycheck reads Income-green even with
 * a tax leg), while the glyph refines to a spending category when recognised;
 * pure account-to-account moves get a neutral transfer glyph.
 */
function resolveGlyph(
  postings: PostingLite[],
  roots: RootNames,
  operatingCurrency: string | undefined,
): {
  glyph: GlyphName;
  tone: RootIcon["tone"];
} {
  const primary = pickPrimaryAccount(postings, roots, operatingCurrency);
  const base = getRootIcon(
    primary && primary !== TRANSFER ? getAccountRoot(primary, roots) : null,
  );
  if (primary === TRANSFER) {
    return { glyph: TRANSFER_GLYPH as GlyphName, tone: base.tone };
  }
  const category = primary ? matchCategory(primary, roots) : null;
  return { glyph: (category as GlyphName) ?? base.glyph, tone: base.tone };
}

interface AccountTypeIconProps {
  /** The entry's postings (account + amount). Drives which account's icon shows
   * and the transfer/category resolution; amounts may be omitted. */
  postings: PostingLite[];
  /** Payee/narration text; when it (or the target account) names a known brand,
   * the row shows that brand's logo instead of the category glyph. */
  payee?: string;
}

/**
 * Leading 40×40 icon for a journal row.
 *
 * Shows, in order: a brand logo (via logo.dev) when the payee or target account
 * names a known brand; a spending-category glyph (Food, Transport, …) inferred
 * from the primary account; a neutral transfer glyph for account-to-account
 * moves; else the entry's root-account glyph. All variants share the same
 * rounded-square geometry and fixed size, so rows never shift.
 */
export const AccountTypeIcon: React.FC<AccountTypeIconProps> = ({
  postings,
  payee,
}) => {
  const { colorTheme, name } = useTheme();
  // Keyed on the domain so a recycled FlatList row that lands on a different
  // brand re-attempts its logo instead of staying on the previous failure.
  const [failedDomain, setFailedDomain] = useState<string | null>(null);

  // A ledger's renamed roots (`Gastos:…`) still read as expenses (w21/073).
  const roots = useLedgerRootNames();
  const operatingCurrency = useOperatingCurrency();
  const accounts = postings.map((p) => p.account);
  const domain = resolveBrandDomain(payee, accounts, roots);
  const serverUrl =
    useReactiveVar(serverUrlOverrideVar) ?? defaultRuntimeServerUrl();
  const logoProxyUrl = logoProxyForServer(
    serverUrl,
    defaultRuntimeServerUrl(),
    config.logoProxyUrl,
  );
  const logoUrl = domain ? buildLogoUrl(domain, logoProxyUrl) : null;

  if (logoUrl && failedDomain !== domain) {
    return (
      <View
        style={[
          styles.container,
          styles.logoChip,
          {
            backgroundColor: colorTheme.black10,
            borderColor: colorTheme.black20,
          },
        ]}
      >
        <Image
          source={{ uri: logoUrl }}
          style={styles.logo}
          resizeMode="cover"
          onError={() => setFailedDomain(domain)}
        />
      </View>
    );
  }

  const { glyph, tone } = resolveGlyph(postings, roots, operatingCurrency);
  const color = tone(colorTheme);
  const alpha = name === "dark" ? TINT_ALPHA.dark : TINT_ALPHA.light;

  return (
    <View
      style={[styles.container, { backgroundColor: withAlpha(color, alpha) }]}
    >
      <Ionicons name={glyph} size={GLYPH_SIZE} color={color} />
    </View>
  );
};
