/**
 * MerchantSettingsPanel — merchant-signed settings: the custom protocol-fee
 * recipient and the per-call maximum for pay-per-use charges.
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  buildSetMerchantFeeRecipientTx,
  buildSetMerchantMaxPerUseTx,
  getMerchantFeeRecipient,
  getMerchantMaxPerUse,
} from "../stellar";
import { MAX_STROOPS } from "../constants";
import { isValidStellarAddress } from "../utils/addressValidation";
import { friendlyError } from "../utils/errors";
import { formatXlm } from "../utils/format";

interface Props {
  merchantKey: string;
  onSign: (xdr: string) => Promise<string>;
  /** Disables changes, e.g. while the contract is paused. */
  disabled?: boolean;
}

/** Parses a positive whole stroop amount within the contract's cap; null when invalid. */
export function parseMaxPerUse(text: string): bigint | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = BigInt(t);
  return n > 0n && n <= MAX_STROOPS ? n : null;
}

export default function MerchantSettingsPanel({ merchantKey, onSign, disabled = false }: Props) {
  const [recipient, setRecipient] = useState<string | null>(null);
  const [maxPerUse, setMaxPerUse] = useState<bigint | null>(null);
  const [recipientInput, setRecipientInput] = useState("");
  const [maxInput, setMaxInput] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const load = useCallback(async () => {
    const [r, m] = await Promise.all([
      getMerchantFeeRecipient(merchantKey),
      getMerchantMaxPerUse(merchantKey),
    ]);
    setRecipient(r ?? null);
    setMaxPerUse(m ?? null);
  }, [merchantKey]);

  useEffect(() => {
    void load();
  }, [load]);

  async function submit(build: () => Promise<string>, success: string) {
    setPending(true);
    setStatus(null);
    try {
      await onSign(await build());
      setStatus({ ok: true, message: success });
      await load();
    } catch (e) {
      setStatus({ ok: false, message: friendlyError(e instanceof Error ? e.message : String(e)) });
    } finally {
      setPending(false);
    }
  }

  const recipientTrimmed = recipientInput.trim();
  const recipientValid = isValidStellarAddress(recipientTrimmed);
  const maxParsed = parseMaxPerUse(maxInput);

  return (
    <section className="card mb-6" aria-label="Merchant settings" data-testid="merchant-settings-panel">
      <h3 className="text-lg font-bold mb-4">Settings</h3>

      <p className="text-sm text-muted">Fee recipient</p>
      <p className="text-sm" data-testid="merchant-fee-recipient">
        {recipient ?? "Not set (defaults to the protocol fee collector)"}
      </p>
      <label className="text-sm" htmlFor="fee-recipient-input">
        New fee recipient
      </label>
      <input
        id="fee-recipient-input"
        className="input"
        placeholder="G…"
        value={recipientInput}
        onChange={(e) => setRecipientInput(e.target.value)}
        aria-invalid={recipientTrimmed !== "" && !recipientValid}
        disabled={disabled || pending}
      />
      {recipientTrimmed !== "" && !recipientValid && (
        <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
          Enter a valid Stellar address.
        </p>
      )}
      <button
        type="button"
        className="btn-primary"
        disabled={disabled || pending || !recipientValid}
        onClick={() =>
          submit(
            () => buildSetMerchantFeeRecipientTx(merchantKey, recipientTrimmed),
            "Fee recipient updated."
          )
        }
      >
        Update fee recipient
      </button>

      <p className="text-sm text-muted" style={{ marginTop: 16 }}>
        Maximum per pay-per-use call
      </p>
      <p className="text-sm" data-testid="merchant-max-per-use">
        {maxPerUse === null ? "Not set" : formatXlm(maxPerUse)}
      </p>
      <label className="text-sm" htmlFor="max-per-use-input">
        New maximum (stroops)
      </label>
      <input
        id="max-per-use-input"
        className="input"
        inputMode="numeric"
        placeholder="e.g. 10000000"
        value={maxInput}
        onChange={(e) => setMaxInput(e.target.value)}
        aria-invalid={maxInput.trim() !== "" && maxParsed === null}
        disabled={disabled || pending}
      />
      {maxInput.trim() !== "" && maxParsed === null && (
        <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
          Enter a whole number of stroops greater than zero.
        </p>
      )}
      <button
        type="button"
        className="btn-primary"
        disabled={disabled || pending || maxParsed === null}
        onClick={() =>
          maxParsed !== null &&
          submit(() => buildSetMerchantMaxPerUseTx(merchantKey, maxParsed), "Maximum updated.")
        }
      >
        Update maximum
      </button>

      {status && (
        <p
          role={status.ok ? "status" : "alert"}
          className="text-sm"
          style={{ color: status.ok ? "var(--color-success)" : "var(--color-danger)" }}
          data-testid="merchant-settings-status"
        >
          {status.message}
        </p>
      )}
    </section>
  );
}
