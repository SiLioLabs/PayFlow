import React, { useState } from "react";
import { buildClearMetadataTx, buildSetMetadataTx } from "../stellar";
import { CONTRACT_LIMITS } from "../constants";
import { friendlyError } from "../utils/errors";

interface Props {
  userKey: string;
  /** Current on-chain label, if any. */
  label?: string;
  onSign: (xdr: string) => Promise<string>;
  /** Called after a label was saved or cleared so the caller can refetch. */
  onChanged: () => void;
}

/** UTF-8 byte length, the unit the contract limits labels in. */
export function labelByteLength(label: string): number {
  return new TextEncoder().encode(label).length;
}

/** Lets the subscriber name, rename or clear their subscription label. */
export default function SubscriptionLabelEditor({ userKey, label, onSign, onChanged }: Props) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(label ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const trimmed = value.trim();
  const bytes = labelByteLength(trimmed);
  const tooLong = bytes > CONTRACT_LIMITS.MAX_METADATA_LABEL_BYTES;

  async function run(build: () => Promise<string>) {
    setPending(true);
    setError(null);
    try {
      await onSign(await build());
      setEditing(false);
      onChanged();
    } catch (e) {
      setError(friendlyError(e instanceof Error ? e.message : String(e)));
    } finally {
      setPending(false);
    }
  }

  if (!editing) {
    return (
      <button
        type="button"
        className="btn-secondary btn-sm"
        data-testid="label-edit"
        onClick={() => {
          setValue(label ?? "");
          setError(null);
          setEditing(true);
        }}
      >
        {label ? "Rename" : "Add label"}
      </button>
    );
  }

  return (
    <form
      data-testid="label-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (trimmed && !tooLong) void run(() => buildSetMetadataTx(userKey, trimmed));
      }}
    >
      <label className="text-sm" htmlFor="subscription-label-input">
        Label
      </label>
      <input
        id="subscription-label-input"
        className="input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        aria-invalid={tooLong}
        aria-describedby="subscription-label-hint"
        disabled={pending}
      />
      <p id="subscription-label-hint" className="text-xs text-muted" data-testid="label-hint">
        {bytes}/{CONTRACT_LIMITS.MAX_METADATA_LABEL_BYTES} bytes
      </p>
      {tooLong && (
        <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
          Label is too long. Keep it within {CONTRACT_LIMITS.MAX_METADATA_LABEL_BYTES} bytes.
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }} data-testid="label-error">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" className="btn-secondary" onClick={() => setEditing(false)} disabled={pending}>
          Cancel
        </button>
        {label && (
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void run(() => buildClearMetadataTx(userKey))}
            disabled={pending}
          >
            Remove
          </button>
        )}
        <button type="submit" className="btn-primary" disabled={pending || !trimmed || tooLong}>
          {pending ? "Saving…" : "Save"}
        </button>
      </div>
    </form>
  );
}
