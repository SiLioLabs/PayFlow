import React, { useMemo } from "react";
import { formatXlm } from "../utils/format";
import { useI18n } from "../i18n";

interface Props {
  history: bigint[];
}

const RevenueSparklineComponent: React.FC<Props> = ({ history }) => {
  const { t } = useI18n();
  const maxVal = useMemo(() => {
    return history.reduce((a, b) => (a > b ? a : b), 0n);
  }, [history]);

  const points = useMemo(() => {
    if (history.length === 0) return [];
    const w = 140;
    const h = 40;
    const margin = 4;
    const usableHeight = h - margin * 2; // 32
    const xSpacing = history.length > 1 ? w / (history.length - 1) : w;
    const maxBig = maxVal > 0n ? maxVal : 1n;

    return history.map((val, idx) => {
      const x = idx * xSpacing;
      const y = h - margin - Number((val * BigInt(usableHeight)) / maxBig);
      return { x, y, value: val, index: idx };
    });
  }, [history, maxVal]);

  const polylinePoints = useMemo(() => {
    return points.map((p) => `${p.x},${p.y}`).join(" ");
  }, [points]);

  if (history.length === 0) {
    return <p className="text-xs text-muted">{t("merchant.revenue.noData")}</p>;
  }

  return (
    <div className="revenue-sparkline-container" style={{ width: "100%" }}>
      <style>{`
        .sparkline-point {
          fill: var(--color-primary);
          stroke: var(--color-bg-primary);
          stroke-width: 1.5;
          cursor: pointer;
          transition: r 0.2s ease, fill 0.2s ease;
        }
        .sparkline-point:hover,
        .sparkline-point:focus-visible {
          r: 5;
          fill: var(--color-primary);
        }
        .sparkline-point:focus-visible {
          stroke: var(--color-text);
          stroke-width: 2.5;
        }
        @media (prefers-reduced-motion: reduce) {
          .sparkline-point {
            transition: none !important;
          }
        }
        @media (forced-colors: active) {
          .sparkline-point {
            stroke: CanvasText;
            fill: ButtonText;
          }
          .sparkline-point:hover,
          .sparkline-point:focus-visible {
            fill: Highlight;
            stroke: Highlight;
          }
          .sparkline-point:focus-visible {
            outline: 2px solid Highlight;
            outline-offset: 2px;
          }
        }
      `}</style>
      <svg
        role="img"
        aria-label={t("merchant.revenue.sparklineAriaLabel")}
        aria-describedby="revenue-data-table"
        viewBox="0 0 140 40"
        width="100%"
        height="40px"
        style={{ overflow: "visible" }}
      >
        <polyline
          fill="none"
          stroke="var(--color-primary)"
          strokeWidth="2"
          points={polylinePoints}
        />
        {points.map((p) => (
          <circle key={p.index} cx={p.x} cy={p.y} r="3" className="sparkline-point" tabIndex={0}>
            <title>{formatXlm(p.value)}</title>
          </circle>
        ))}
      </svg>

      {/* Visually hidden table for accessibility */}
      <table id="revenue-data-table" className="sr-only">
        <caption>{t("merchant.revenue.tableCaption")}</caption>
        <thead>
          <tr>
            <th scope="col">{t("merchant.revenue.dayColumn")}</th>
            <th scope="col">{t("merchant.revenue.revenueColumn")}</th>
          </tr>
        </thead>
        <tbody>
          {history.map((dayRev, idx) => (
            <tr key={idx}>
              <td>{t("merchant.revenue.dayLabel", { day: idx + 1 })}</td>
              <td>{formatXlm(dayRev)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
};

export const RevenueSparkline = React.memo(RevenueSparklineComponent);
export default RevenueSparkline;
