/**
 * MerchantRowActions — merchant-initiated actions on one subscriber row:
 * extend the trial and refund the most recent charge.
 *
 * Both contract calls also call `user.require_auth()`, so the subscriber's wallet
 * must co-authorize the transaction. The dialogs say so; without the subscriber's
 * authorization the network rejects the transaction and the error is shown here.
 */
import React, { useState } from "react";
import { buildExtendTrialTx, buildRefundLastChargeTx } from "../stellar";
import { friendlyError } from "../utils/errors";

/** Contract bound per `extend_trial` call (90 days); see CONTRACT_LIMITS in constants.ts. */
export const MAX_TRIAL_EXTENSION_DAYS = 90;
const SECONDS_PER_DAY_BIG = 86_400n;

/** Whole days within 1..MAX_TRIAL_EXTENSION_DAYS, or null when the input is not acceptable. */
export function parseExtensionDays(text: string): number | null {
  const t = text.trim();
  if (!/^\d+$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 && n <= MAX_TRIAL_EXTENSION_DAYS ? n : null;
}

interface Props {
  subscriber: string;
  merchantKey: string;
  onSign: (xdr: string) => Promise<string>;
  /** Disables both actions, e.g. while the contract is paused or the wallet is not this merchant. */
  disabled?: boolean;
  onDone?: (kind: "extend-trial" | "refund-last-charge", hash: string) => void;
}

type Mode = null | "extend" | "refund";

export default function MerchantRowActions({ subscriber, merchantKey, onSign, disabled = false, onDone }: Props) {
  const [mode, setMode] = useState<Mode>(null);
  const [days, setDays] = useState("7");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const parsedDays = parseExtensionDays(days);

  function close() {
    setMode(null);
    setError(null);
  }

  async function run(kind: "extend-trial" | "refund-last-charge", build: () => Promise<string>) {
    setPending(true);
    setError(null);
    try {
      const hash = await onSign(await build());
      setMode(null);
      onDone?.(kind, hash);
    } catch (e) {
      setError(friendlyError(e instanceof Error ? e.message : String(e)));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="btn-secondary mst-action-btn"
        data-testid={`mst-extend-${subscriber}`}
        aria-label={`Extend trial for ${subscriber}`}
        disabled={disabled || pending}
        onClick={() => setMode("extend")}
      >
        Extend trial
      </button>
      <button
        type="button"
        className="btn-secondary mst-action-btn"
        data-testid={`mst-refund-last-${subscriber}`}
        aria-label={`Refund last charge for ${subscriber}`}
        disabled={disabled || pending}
        onClick={() => setMode("refund")}
      >
        Refund last charge
      </button>

      {mode && (
        <div className="modal-overlay" onClick={close}>
          <div
            className="modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mst-action-title"
            data-testid="mst-action-dialog"
            onClick={(e) => e.stopPropagation()}
          >
            {mode === "extend" ? (
              <>
                <h3 id="mst-action-title">Extend trial</h3>
                <p>
                  Push this subscriber&apos;s first charge back. The subscriber&apos;s wallet must also
                  authorize the change.
                </p>
                <label className="text-sm" htmlFor="mst-extend-days">
                  Days to add (1–{MAX_TRIAL_EXTENSION_DAYS})
                </label>
                <input
                  id="mst-extend-days"
                  className="input"
                  inputMode="numeric"
                  value={days}
                  onChange={(e) => setDays(e.target.value)}
                  aria-invalid={parsedDays === null}
                  disabled={pending}
                />
                {parsedDays === null && (
                  <p role="alert" className="text-xs" style={{ color: "var(--color-danger)" }}>
                    Enter a whole number of days from 1 to {MAX_TRIAL_EXTENSION_DAYS}.
                  </p>
                )}
              </>
            ) : (
              <>
                <h3 id="mst-action-title">Refund last charge?</h3>
                <p>
                  Returns this subscriber&apos;s most recent charge from your revenue. The subscriber&apos;s wallet
                  must also authorize the refund, and it can only be done once per charge.
                </p>
              </>
            )}
            {error && (
              <p role="alert" className="text-sm" style={{ color: "var(--color-danger)" }} data-testid="mst-action-error">
                {error}
              </p>
            )}
            <div className="modal-actions">
              <button type="button" className="btn-secondary" onClick={close} disabled={pending}>
                Cancel
              </button>
              {mode === "extend" ? (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={pending || parsedDays === null}
                  onClick={() =>
                    parsedDays !== null &&
                    run("extend-trial", () =>
                      buildExtendTrialTx(merchantKey, subscriber, BigInt(parsedDays) * SECONDS_PER_DAY_BIG)
                    )
                  }
                >
                  {pending ? "Extending…" : "Extend trial"}
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={pending}
                  onClick={() => run("refund-last-charge", () => buildRefundLastChargeTx(merchantKey, subscriber))}
                >
                  {pending ? "Refunding…" : "Refund charge"}
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
