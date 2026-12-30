/**
 * LimitsPanel — admin controls for protocol limits: batch size, minimum billing
 * interval, maximum pause duration and the global hourly volume cap.
 *
 * Validation mirrors the contract setters (contract/src/admin_api.rs), so an
 * invalid value is rejected here before a transaction is built.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  buildSetGlobalVolumeCapTx,
  buildSetMaxBatchSizeTx,
  buildSetMaxPauseSecondsTx,
  buildSetMinIntervalTx,
  getProtocolLimits,
  type ProtocolLimits,
} from "../../stellar";
import { friendlyError } from "../../utils/errors";

/** Mirrors `MAX_BATCH_SIZE_CEILING` in contract/src/caps.rs. */
export const MAX_BATCH_SIZE_CEILING = 200;

interface Props {
  adminKey: string;
  onSign: (xdr: string) => Promise<string>;
  isAdmin: boolean;
}

type Field = "batch" | "interval" | "pause" | "cap";

/** Parses a non-negative whole number without losing precision; null when invalid. */
export function parseWhole(text: string): bigint | null {
  const t = text.trim();
  return /^\d+$/.test(t) ? BigInt(t) : null;
}

/** Returns an error message for `text`, or null when the contract would accept it. */
export function validateLimit(field: Field, text: string): string | null {
  const n = parseWhole(text);
  if (n === null) return "Enter a whole number.";
  switch (field) {
    case "batch":
      return n >= 1n && n <= BigInt(MAX_BATCH_SIZE_CEILING)
        ? null
        : `Batch size must be between 1 and ${MAX_BATCH_SIZE_CEILING}.`;
    case "interval":
      return n > 0n ? null : "Minimum interval must be greater than zero.";
    case "pause":
      return null;
    case "cap":
      return n > 0n ? null : "Volume cap must be greater than zero.";
  }
}

export default function LimitsPanel({ adminKey, onSign, isAdmin }: Props) {
  const [limits, setLimits] = useState<ProtocolLimits | null>(null);
  const [inputs, setInputs] = useState<Record<Field, string>>({
    batch: "",
    interval: "",
    pause: "",
    cap: "",
  });
  const [pending, setPending] = useState<Field | null>(null);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const load = useCallback(async () => setLimits(await getProtocolLimits(adminKey)), [adminKey]);
  useEffect(() => {
    void load();
  }, [load]);

  const rows: Array<{
    field: Field;
    label: string;
    current: string;
    build: (value: bigint) => Promise<string>;
  }> = [
    {
      field: "batch",
      label: "Max batch size",
      current: limits ? String(limits.maxBatchSize) : "—",
      build: (v) => buildSetMaxBatchSizeTx(adminKey, Number(v)),
    },
    {
      field: "interval",
      label: "Minimum billing interval (seconds)",
      current: limits ? limits.minInterval.toString() : "—",
      build: (v) => buildSetMinIntervalTx(adminKey, v),
    },
    {
      field: "pause",
      label: "Maximum pause duration (seconds)",
      current: limits ? limits.maxPauseSeconds.toString() : "—",
      build: (v) => buildSetMaxPauseSecondsTx(adminKey, v),
    },
    {
      field: "cap",
      label: "Global hourly volume cap (stroops)",
      current: limits ? limits.globalVolumeCap.toString() : "—",
      build: (v) => buildSetGlobalVolumeCapTx(adminKey, v),
    },
  ];

  async function update(field: Field, build: (v: bigint) => Promise<string>) {
    const value = parseWhole(inputs[field]);
    if (value === null || validateLimit(field, inputs[field])) return;
    setPending(field);
    setStatus(null);
    try {
      await onSign(await build(value));
      setStatus({ ok: true, message: "Limit updated." });
      setInputs((prev) => ({ ...prev, [field]: "" }));
      await load();
    } catch (e) {
      setStatus({ ok: false, message: friendlyError(e instanceof Error ? e.message : String(e)) });
    } finally {
      setPending(null);
    }
  }

  return (
    <section aria-label="Protocol limits" data-testid="limits-panel">
      <h3 className="text-lg font-semibold">Protocol Limits</h3>
      {rows.map(({ field, label, current, build }) => {
        const error = inputs[field].trim() === "" ? null : validateLimit(field, inputs[field]);
        const id = `limit-${field}`;
        return (
          <div key={field} className="mb-4">
            <label className="text-sm" htmlFor={id}>
              {label}
            </label>
            <p className="text-xs text-muted">
              Current: <span data-testid={`${id}-current`}>{current}</span>
            </p>
            <input
              id={id}
              className="input"
              inputMode="numeric"
              value={inputs[field]}
              onChange={(e) => setInputs((prev) => ({ ...prev, [field]: e.target.value }))}
              aria-invalid={error !== null}
              disabled={!isAdmin || pending !== null}
            />
            {error && (
              <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
                {error}
              </p>
            )}
            <button
              type="button"
              className="btn-primary"
              aria-label={`Update ${label}`}
              disabled={
                !isAdmin || pending !== null || inputs[field].trim() === "" || error !== null
              }
              onClick={() => update(field, build)}
            >
              {pending === field ? "Updating…" : "Update"}
            </button>
          </div>
        );
      })}
      {!isAdmin && (
        <p className="text-xs text-muted">Only the contract admin can change protocol limits.</p>
      )}
      {status && (
        <p
          role={status.ok ? "status" : "alert"}
          className="text-sm"
          style={{ color: status.ok ? "var(--color-success)" : "var(--color-danger)" }}
          data-testid="limits-status"
        >
          {status.message}
        </p>
      )}
    </section>
  );
}
