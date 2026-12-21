import React from "react";
import ThemeToggle from "./ThemeToggle";
import Spinner from "./Spinner";
import { useI18n } from "../i18n";

interface Props {
  onConnect: () => void;
  error: string | null;
  loading?: boolean;
}

export default function ConnectWallet({ onConnect, error, loading = false }: Props) {
  const { t } = useI18n();

  return (
    <div className="card connect-wallet">
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: "16px" }}>
        <p className="connect-wallet__hint" style={{ margin: 0 }}>{t("wallet.connectHint")}</p>
        <ThemeToggle />
      </div>

      <button
        onClick={onConnect}
        className="btn-primary w-full"
        disabled={loading}
        aria-label={loading ? t("wallet.connecting") : undefined}
      >
        {loading ? <Spinner size="sm" /> : t("wallet.connect")}
      </button>

      {error && (
        <p role="alert" className="text-danger mt-2">
          {error}
        </p>
      )}
    </div>
  );
}