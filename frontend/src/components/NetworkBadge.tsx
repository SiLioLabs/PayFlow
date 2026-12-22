import React from "react";
import { isMainnetPassphrase } from "../utils/network";
import { NETWORK_PASSPHRASE } from "../stellar";
import { useI18n } from "../i18n";

/**
 * NetworkBadge: displays Testnet or Mainnet label derived from NETWORK_PASSPHRASE (#59)
 * Uses .badge-testnet / .badge-mainnet CSS classes — zero inline styles.
 * Always visible (App shell + WalletBar) so users can tell network at a glance.
 * Mainnet badge uses danger styling to draw attention per the caution in docs/security/SECURITY-MODEL.md.
 */
export default function NetworkBadge() {
  const { t } = useI18n();
  const passphrase = NETWORK_PASSPHRASE;
  const isMainnet = isMainnetPassphrase(passphrase);
  const networkName = isMainnet ? t("common.network.mainnet") : t("common.network.testnet");

  return (
    <span
      data-testid="network-badge"
      aria-label={t("common.network.ariaLabel", { network: networkName })}
      title={isMainnet ? t("common.network.mainnetTooltip") : t("common.network.testnetTooltip")}
      className={`badge ${isMainnet ? "badge-mainnet" : "badge-testnet"}`}
    >
      {networkName}
    </span>
  );
}