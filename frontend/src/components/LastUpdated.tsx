import React, { useEffect, useState } from "react";
import { useI18n } from "../i18n";

interface Props {
  timestamp: number | null;
  onRefresh: () => void;
}

export default function LastUpdated({ timestamp, onRefresh }: Props) {
  const { t } = useI18n();
  const [relativeTime, setRelativeTime] = useState<string>("");

  useEffect(() => {
    if (!timestamp) {
      setRelativeTime("");
      return;
    }

    const updateRelativeTime = () => {
      const seconds = Math.floor((Date.now() - timestamp) / 1000);
      if (seconds < 5) {
        setRelativeTime(t("common.lastUpdated.justNow"));
      } else if (seconds < 60) {
        setRelativeTime(t("common.lastUpdated.secondsAgo", { seconds }));
      } else if (seconds < 3600) {
        const minutes = Math.floor(seconds / 60);
        setRelativeTime(t("common.lastUpdated.minutesAgo", { minutes }));
      } else {
        const hours = Math.floor(seconds / 3600);
        setRelativeTime(t("common.lastUpdated.hoursAgo", { hours }));
      }
    };

    updateRelativeTime();
    // Update every 5 seconds to keep it fresh
    const interval = setInterval(updateRelativeTime, 5000);
    return () => clearInterval(interval);
  }, [timestamp, t]);

  if (!timestamp) return null;

  return (
    <div className="flex items-center gap-2" data-testid="last-updated">
      <span className="text-sm text-muted">
        {t("common.lastUpdated.updated", { time: relativeTime })}
      </span>
      <button
        onClick={onRefresh}
        className="btn-secondary"
        style={{ padding: "4px 8px", fontSize: "0.875rem" }}
        aria-label={t("common.lastUpdated.refreshAriaLabel")}
      >
        {t("common.lastUpdated.refresh")}
      </button>
    </div>
  );
}