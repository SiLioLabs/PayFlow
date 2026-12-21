import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  Button,
  Card,
  Form,
  InputGroup,
  Spinner,
} from 'react-bootstrap';
import { useTransaction } from '../../hooks/useTransaction';
import {
  buildClearOperatorTx,
  buildSetKeeperTipBpsTx,
  buildSetOperatorTx,
  getKeeperTipBps,
  getOperator,
} from '../../lib/contract';
import { isValidEd25519Address } from '../../lib/address';
import { shortenAddress } from '../../lib/format';

export const KEEPER_TIP_BPS_MIN = 0;
export const KEEPER_TIP_BPS_MAX = 10_000;

export interface OperatorAdminPanelProps {
  adminKey: string;
  onSign: (txXdr: string) => Promise<void>;
  isAdmin: boolean;
}

export function OperatorAdminPanel({
  adminKey,
  onSign,
  isAdmin,
}: OperatorAdminPanelProps) {
  const [operator, setOperator] = useState<string | null>(null);
  const [keeperTipBps, setKeeperTipBps] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [operatorInput, setOperatorInput] = useState('');
  const [operatorError, setOperatorError] = useState<string | null>(null);

  const [tipInput, setTipInput] = useState('');
  const [tipError, setTipError] = useState<string | null>(null);

  const { submit, pending } = useTransaction();

  const loadState = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [op, tip] = await Promise.all([
        getOperator(adminKey),
        getKeeperTipBps(adminKey),
      ]);
      setOperator(op ?? null);
      setKeeperTipBps(tip ?? null);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load operator settings');
    } finally {
      setLoading(false);
    }
  }, [adminKey]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  const controlsDisabled = !isAdmin || pending;

  const handleSetOperator = async () => {
    setOperatorError(null);
    const trimmed = operatorInput.trim();
    if (!trimmed) {
      setOperatorError('Operator address is required.');
      return;
    }
    if (!isValidEd25519Address(trimmed)) {
      setOperatorError('Invalid Stellar address. Must be a valid Ed25519 public key.');
      return;
    }
    try {
      const txXdr = await buildSetOperatorTx(adminKey, trimmed);
      await submit(() => onSign(txXdr));
      setOperatorInput('');
      await loadState();
    } catch (e) {
      setOperatorError(e instanceof Error ? e.message : 'Failed to set operator');
    }
  };

  const handleClearOperator = async () => {
    setOperatorError(null);
    try {
      const txXdr = await buildClearOperatorTx(adminKey);
      await submit(() => onSign(txXdr));
      await loadState();
    } catch (e) {
      setOperatorError(e instanceof Error ? e.message : 'Failed to clear operator');
    }
  };

  const handleSetKeeperTip = async () => {
    setTipError(null);
    const trimmed = tipInput.trim();
    if (!trimmed) {
      setTipError('Keeper tip is required.');
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      setTipError('Keeper tip must be a whole number of basis points.');
      return;
    }
    const value = Number(trimmed);
    if (
      !Number.isFinite(value) ||
      value < KEEPER_TIP_BPS_MIN ||
      value > KEEPER_TIP_BPS_MAX
    ) {
      setTipError(
        `Keeper tip must be between ${KEEPER_TIP_BPS_MIN} and ${KEEPER_TIP_BPS_MAX} bps.`,
      );
      return;
    }
    try {
      const txXdr = await buildSetKeeperTipBpsTx(adminKey, value);
      await submit(() => onSign(txXdr));
      setTipInput('');
      await loadState();
    } catch (e) {
      setTipError(e instanceof Error ? e.message : 'Failed to set keeper tip');
    }
  };

  const operatorDisplay = useMemo(() => {
    if (!operator) return 'Not set';
    return shortenAddress(operator);
  }, [operator]);

  const tipDisplay = useMemo(() => {
    if (keeperTipBps === null || keeperTipBps === undefined) return 'Not set';
    return `${keeperTipBps} bps (${(keeperTipBps / 100).toFixed(2)}%)`;
  }, [keeperTipBps]);

  return (
    <Card className="mb-4">
      <Card.Header>
        <strong>Operator &amp; Keeper Tip</strong>
      </Card.Header>
      <Card.Body>
        {!isAdmin && (
          <Alert variant="warning">
            Admin access required. Connect an admin wallet to manage the operator
            role and keeper tip.
          </Alert>
        )}

        {loading ? (
          <div className="text-center py-3">
            <Spinner animation="border" size="sm" /> Loading…
          </div>
        ) : error ? (
          <Alert variant="danger" className="d-flex justify-content-between align-items-center">
            <span>{error}</span>
            <Button size="sm" variant="outline-danger" onClick={() => void loadState()}>
              Retry
            </Button>
          </Alert>
        ) : (
          <>
            <div className="mb-3">
              <div className="text-muted small">Current operator</div>
              <div
                className="font-monospace"
                title={operator ?? 'Not set'}
              >
                {operatorDisplay}
              </div>
            </div>

            <div className="mb-3">
              <div className="text-muted small">Current keeper tip</div>
              <div>{tipDisplay}</div>
            </div>

            <hr />

            <Form onSubmit={(e) => { e.preventDefault(); void handleSetOperator(); }}>
              <Form.Group className="mb-2" controlId="operatorAddress">
                <Form.Label>Operator address</Form.Label>
                <Form.Control
                  type="text"
                  placeholder="G..."
                  value={operatorInput}
                  onChange={(e) => setOperatorInput(e.target.value)}
                  isInvalid={!!operatorError}
                  disabled={controlsDisabled}
                />
                <Form.Control.Feedback type="invalid">
                  {operatorError}
                </Form.Control.Feedback>
              </Form.Group>

              <Alert variant="info" className="small">
                The operator role can perform emergency pause/unpause and other
                operational actions on the protocol. Only set an address you
                trust.
              </Alert>

              <div className="d-flex gap-2 mb-4">
                <Button
                  type="submit"
                  variant="primary"
                  disabled={controlsDisabled}
                >
                  Set operator
                </Button>
                <Button
                  type="button"
                  variant="outline-danger"
                  disabled={controlsDisabled || !operator}
                  onClick={() => void handleClearOperator()}
                >
                  Clear operator
                </Button>
              </div>
            </Form>

            <Form onSubmit={(e) => { e.preventDefault(); void handleSetKeeperTip(); }}>
              <Form.Group className="mb-2" controlId="keeperTipBps">
                <Form.Label>Keeper tip (bps)</Form.Label>
                <InputGroup hasValidation>
                  <Form.Control
                    type="number"
                    min={KEEPER_TIP_BPS_MIN}
                    max={KEEPER_TIP_BPS_MAX}
                    step={1}
                    placeholder={`${KEEPER_TIP_BPS_MIN}–${KEEPER_TIP_BPS_MAX}`}
                    value={tipInput}
                    onChange={(e) => setTipInput(e.target.value)}
                    isInvalid={!!tipError}
                    disabled={controlsDisabled}
                  />
                  <Form.Control.Feedback type="invalid">
                    {tipError}
                  </Form.Control.Feedback>
                </InputGroup>
                <Form.Text className="text-muted">
                  Valid range: {KEEPER_TIP_BPS_MIN}–{KEEPER_TIP_BPS_MAX} bps
                  ({(KEEPER_TIP_BPS_MIN / 100).toFixed(2)}%–
                  {(KEEPER_TIP_BPS_MAX / 100).toFixed(2)}%).
                </Form.Text>
              </Form.Group>

              <Button
                type="submit"
                variant="primary"
                disabled={controlsDisabled}
              >
                Set keeper tip
              </Button>
            </Form>
          </>
        )}
      </Card.Body>
    </Card>
  );
}

export default OperatorAdminPanel;