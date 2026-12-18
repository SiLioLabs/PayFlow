import React, { useEffect, useState } from "react";
import { getAllowance } from "../stellar";
import { formatXlm } from "../utils/format";
import { useI18n } from "../i18n";

interface Props {
  userKey: string;
  subscriptionAmount: bigint;
  refreshTrigger: number;
  tokenId?: string;
}

export default function AllowanceDisplay({
  userKey,
  subscriptionAmount,
  refreshTrigger,
  tokenId,
}: Props) {
  const { t } = useI18n();
  const [allowance, setAllowance] = useState<bigint | null>(null);
  const [loading, setLoading] = useState(true);

  const [prevUserKey, setPrevUserKey] = useState(userKey);
  if (userKey !== prevUserKey) {
    setPrevUserKey(userKey);
    setAllowance(null);
    setLoading(true);
  }

  useEffect(() => {
    setLoading(true);
    getAllowance(userKey, tokenId)
      .then(setAllowance)
      .catch(() => setAllowance(null))
      .finally(() => setLoading(false));
  }, [userKey, refreshTrigger, tokenId]);

  if (loading) {
    return (
      <div className="allowance-display">
        <span className="text-muted">{t("wallet.allowance.label")}</span>
        <span className="text-mono">{t("wallet.allowance.loading")}</span>
      </div>
    );
  }

  if (allowance === null) {
    return (
      <div className="allowance-display">
        <span className="text-muted">{t("wallet.allowance.label")}</span>
        <span className="text-error">{t("wallet.allowance.unavailable")}</span>
      </div>
    );
  }

  const warningMultiplier = 3n;
  const criticalMultiplier = 1n;

  let healthState = t("wallet.allowance.healthy");
  let badgeClass = "badge-success";

  if (allowance < subscriptionAmount * criticalMultiplier) {
    healthState = t("wallet.allowance.critical");
    badgeClass = "badge-error";
  } else if (allowance < subscriptionAmount * warningMultiplier) {
    healthState = t("wallet.allowance.warning");
    badgeClass = "badge-warning";
  }

  return (
    <div className="allowance-display">
      <span className="text-muted">{t("wallet.allowance.label")}</span>
      <span className="text-mono">{formatXlm(allowance)}</span>
      <span className={`badge ${badgeClass}`}>{healthState}</span>
    </div>
  );
}
