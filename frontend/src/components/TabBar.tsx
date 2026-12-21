import React, { useCallback, useRef } from "react";
import { useResponsive } from "../hooks/useResponsive";
import { useI18n } from "../i18n";

type Tab = "dashboard" | "subscribe" | "merchant" | "admin";

const TAB_LABEL_KEYS: Record<Tab, string> = {
  dashboard: "common.tabs.dashboard",
  subscribe: "common.tabs.subscribe",
  merchant: "common.tabs.merchant",
  admin: "common.tabs.admin",
};

interface Props {
  tabs: readonly Tab[];
  activeTab: Tab;
  onTabChange: (tab: Tab) => void;
}

export default function TabBar({ tabs, activeTab, onTabChange }: Props) {
  const { isMobile } = useResponsive();
  const { t } = useI18n();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent, index: number) => {
      let newIndex = index;
      const tabCount = tabs.length;

      switch (event.key) {
        case "ArrowRight":
          event.preventDefault();
          newIndex = (index + 1) % tabCount;
          break;
        case "ArrowLeft":
          event.preventDefault();
          newIndex = (index - 1 + tabCount) % tabCount;
          break;
        case "Home":
          event.preventDefault();
          newIndex = 0;
          break;
        case "End":
          event.preventDefault();
          newIndex = tabCount - 1;
          break;
        default:
          return;
      }

      tabRefs.current[newIndex]?.focus();
      onTabChange(tabs[newIndex]);
    },
    [tabs, onTabChange]
  );

  return (
    <nav
      className={`tab-bar${isMobile ? " tab-bar--mobile" : ""}`}
      aria-label={t("common.tabs.mainNavigation")}
      role="tablist"
    >
      {tabs.map((t, index) => {
        const isActive = activeTab === t;
        return (
          <button
            key={t}
            ref={(el) => (tabRefs.current[index] = el)}
            role="tab"
            onClick={() => onTabChange(t)}
            onKeyDown={(e) => handleKeyDown(e, index)}
            className={`tab-button${isActive ? " tab-button--active" : ""}`}
            aria-selected={isActive}
            aria-controls={`panel-${t}`}
            id={`tab-${t}`}
            tabIndex={isActive ? 0 : -1}
            // Inline style ensures minimum 44×44px touch target per WCAG 2.5.5
            // even if CSS is not yet loaded
            style={{ minHeight: 44, minWidth: 44 }}
          >
            {t(TAB_LABEL_KEYS[t])}
          </button>
        );
      })}
    </nav>
  );
}
