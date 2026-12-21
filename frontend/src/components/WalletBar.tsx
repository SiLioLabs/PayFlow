import React from "react";
import { formatAddress } from "../utils/format";
import CopyButton from "./CopyButton";
import NetworkBadge from "./NetworkBadge";
import BalanceDisplay from "./BalanceDisplay";
import AmountUnitToggle from "./AmountUnitToggle";
import NotificationCenter from "./NotificationCenter";
import TxQueuePanel from "./TxQueuePanel";
import { useTxQueue } from "../services/txQueue";
import type { Notification } from "../hooks/useToast";
import type { ToastVariant } from "../hooks/useToast";
import type { NotificationPreferences } from "../context/ToastContext";
import ThemeToggle from "./ThemeToggle";
import { useI18n } from "../i18n";

import { WalletAdapter } from "../services/wallets/WalletAdapter";

interface WalletBarProps {
  publicKey: string;
  activeAdapter: WalletAdapter | null;
  onDisconnect: () => void;
  notifications?: Notification[];
  unreadCount?: number;
  onMarkAllRead?: () => void;
  onClearNotifications?: () => void;
  notificationPreferences?: NotificationPreferences;
  onNotificationPreferenceChange?: (category: ToastVariant, enabled: boolean) => void;
}

export default function WalletBar({
  publicKey,
  activeAdapter,
  onDisconnect,
  notifications = [],
  unreadCount = 0,
  onMarkAllRead = () => {},
  onClearNotifications = () => {},
  notificationPreferences = { success: true, error: true, info: true },
  onNotificationPreferenceChange = () => {},
}: WalletBarProps) {
  const { queueDepth } = useTxQueue();
  const { t } = useI18n();

  return (
    <div className="card wallet-bar">
      <div className="wallet-bar__content">
        {queueDepth > 0 && (
          <div className="wallet-bar__queue-badge badge badge-warning">
            {queueDepth > 1
              ? t("wallet.pendingTransactionsPlural", { count: queueDepth })
              : t("wallet.pendingTransactions", { count: queueDepth })}
          </div>
        )}
        <TxQueuePanel />
        <div className="wallet-bar__connection">
          <span className="wallet-bar__label">
            {t("wallet.connectedVia", {
              provider: activeAdapter
                ? `${activeAdapter.icon} ${activeAdapter.name}`
                : t("wallet.walletFallback"),
            })}
          </span>
          <div className="wallet-bar__address-row">
            <span className="wallet-bar__address">{formatAddress(publicKey)}</span>
            <CopyButton text={publicKey} ariaLabel={t("wallet.copyAddress")} />
          </div>
        </div>
        <BalanceDisplay address={publicKey} />
        <NetworkBadge />
        <AmountUnitToggle />
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <ThemeToggle />
        <NotificationCenter
          notifications={notifications}
          unreadCount={unreadCount}
          onMarkAllRead={onMarkAllRead}
          onClearAll={onClearNotifications}
          notificationPreferences={notificationPreferences}
          onNotificationPreferenceChange={onNotificationPreferenceChange}
        />
        <button onClick={onDisconnect} className="btn-secondary">
          {t("wallet.disconnect")}
        </button>
      </div>
    </div>
  );
}
