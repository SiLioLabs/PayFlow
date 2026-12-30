/**
 * OperatorAdminPanel — admin controls for the emergency operator role and the
 * keeper tip (basis points of the protocol fee paid to the keeper per charge).
 */
import React, { useCallback, useEffect, useState } from "react";
import {
  buildSetKeeperTipBpsTx,
  buildSetOperatorTx,
  getKeeperTipBps,
  getOperator,
} from "../../stellar";
import { isValidStellarAddress } from "../../utils/addressValidation";
import { friendlyError } from "../../utils/errors";

/** The tip is a share of the protocol fee, so it cannot exceed 10,000 bps (100%). */
export const MAX_KEEPER_TIP_BPS = 10_000;

interface Props {
  adminKey: string;
  onSign: (xdr: string) => Promise<string>;
  isAdmin: boolean;
}

export default function OperatorAdminPanel({ adminKey, onSign, isAdmin }: Props) {
  const [operator, setOperator] = useState<string | null>(null);
  const [tipBps, setTipBps] = useState<number | null>(null);
  const [operatorInput, setOperatorInput] = useState("");
  const [tipInput, setTipInput] = useState("");
  const [pending, setPending] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; message: string } | null>(null);

  const load = useCallback(async () => {
    const [op, tip] = await Promise.all([getOperator(adminKey), getKeeperTipBps(adminKey)]);
    setOperator(op);
    setTipBps(tip);
  }, [adminKey]);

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

  const operatorValid = isValidStellarAddress(operatorInput.trim());
  const tipNumber = Number(tipInput);
  const tipValid =
    tipInput.trim() !== "" &&
    Number.isInteger(tipNumber) &&
    tipNumber >= 0 &&
    tipNumber <= MAX_KEEPER_TIP_BPS;

  return (
    <section aria-label="Operator and keeper tip" data-testid="operator-panel">
      <h3 className="text-lg font-semibold">Operator &amp; Keeper Tip</h3>

      <p className="text-sm">
        Operator:{" "}
        <span data-testid="operator-current">{operator ?? "Not set"}</span>
      </p>
      <label className="text-sm" htmlFor="operator-input">
        New operator address
      </label>
      <input
        id="operator-input"
        className="input"
        value={operatorInput}
        onChange={(e) => setOperatorInput(e.target.value)}
        aria-invalid={operatorInput.trim() !== "" && !operatorValid}
        disabled={!isAdmin || pending}
      />
      {operatorInput.trim() !== "" && !operatorValid && (
        <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
          Enter a valid Stellar address.
        </p>
      )}
      <div className="modal-actions">
        <button
          type="button"
          className="btn-primary"
          disabled={!isAdmin || pending || !operatorValid}
          onClick={() =>
            submit(() => buildSetOperatorTx(adminKey, operatorInput.trim()), "Operator updated.")
          }
        >
          Set operator
        </button>
        <button
          type="button"
          className="btn-secondary"
          disabled={!isAdmin || pending || operator === null}
          onClick={() => submit(() => buildSetOperatorTx(adminKey, null), "Operator cleared.")}
        >
          Clear operator
        </button>
      </div>

      <p className="text-sm">
        Keeper tip:{" "}
        <span data-testid="keeper-tip-current">{tipBps === null ? "—" : `${tipBps} bps`}</span>
        {tipBps === 0 && <span className="text-muted"> (disabled)</span>}
      </p>
      <label className="text-sm" htmlFor="keeper-tip-input">
        New keeper tip (bps, 0–{MAX_KEEPER_TIP_BPS})
      </label>
      <input
        id="keeper-tip-input"
        className="input"
        inputMode="numeric"
        value={tipInput}
        onChange={(e) => setTipInput(e.target.value)}
        aria-invalid={tipInput.trim() !== "" && !tipValid}
        disabled={!isAdmin || pending}
      />
      {tipInput.trim() !== "" && !tipValid && (
        <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
          Enter a whole number between 0 and {MAX_KEEPER_TIP_BPS}.
        </p>
      )}
      <button
        type="button"
        className="btn-primary"
        disabled={!isAdmin || pending || !tipValid}
        onClick={() =>
          submit(() => buildSetKeeperTipBpsTx(adminKey, tipNumber), "Keeper tip updated.")
        }
      >
        Set keeper tip
      </button>

      {!isAdmin && (
        <p className="text-xs text-muted">Only the contract admin can change these settings.</p>
      )}
      {status && (
        <p
          role={status.ok ? "status" : "alert"}
          className="text-sm"
          style={{ color: status.ok ? "var(--color-success)" : "var(--color-danger)" }}
          data-testid="operator-status"
        >
          {status.message}
        </p>
      )}
    </section>
  );
}
