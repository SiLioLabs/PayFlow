import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CONTRACT_LIMITS } from '../../constants/contractLimits';
import { getContractConfig } from '../../services/contractService';
import { useTransactionPreview } from '../../hooks/useTransactionPreview';
import { useTransaction } from '../../hooks/useTransaction';

export interface LimitsPanelProps {
  adminKey: string;
  onSign: (xdr: string) => Promise<string | void>;
  isAdmin: boolean;
}

interface ContractConfig {
  maxBatchSize: number;
  minInterval: number;
  maxPauseSeconds: number;
  globalVolumeCap: number;
  feeBoundsMin: number;
  feeBoundsMax: number;
}

type SetterKey =
  | 'maxBatchSize'
  | 'minInterval'
  | 'maxPauseSeconds'
  | 'globalVolumeCap'
  | 'feeBounds';

interface FieldConfig {
  key: SetterKey;
  label: string;
  description: string;
  setterName: string;
  min: number;
  max: number;
  step: number;
  unit?: string;
}

const FIELDS: FieldConfig[] = [
  {
    key: 'maxBatchSize',
    label: 'Max Batch Size',
    description: 'Maximum number of items processed in a single batch.',
    setterName: 'set_max_batch_size',
    min: CONTRACT_LIMITS.MAX_BATCH_SIZE_MIN,
    max: CONTRACT_LIMITS.MAX_BATCH_SIZE_MAX,
    step: 1,
  },
  {
    key: 'minInterval',
    label: 'Min Interval',
    description: 'Minimum seconds between consecutive operations.',
    setterName: 'set_min_interval',
    min: CONTRACT_LIMITS.MIN_INTERVAL_MIN,
    max: CONTRACT_LIMITS.MIN_INTERVAL_MAX,
    step: 1,
    unit: 's',
  },
  {
    key: 'maxPauseSeconds',
    label: 'Max Pause Seconds',
    description: 'Maximum duration a pause may last.',
    setterName: 'set_max_pause_seconds',
    min: CONTRACT_LIMITS.MAX_PAUSE_SECONDS_MIN,
    max: CONTRACT_LIMITS.MAX_PAUSE_SECONDS_MAX,
    step: 1,
    unit: 's',
  },
  {
    key: 'globalVolumeCap',
    label: 'Global Volume Cap',
    description: 'Maximum total volume allowed across the protocol.',
    setterName: 'set_global_volume_cap',
    min: CONTRACT_LIMITS.GLOBAL_VOLUME_CAP_MIN,
    max: CONTRACT_LIMITS.GLOBAL_VOLUME_CAP_MAX,
    step: 1,
  },
];

const FEE_BOUNDS_FIELD: FieldConfig = {
  key: 'feeBounds',
  label: 'Fee Bounds',
  description: 'Minimum and maximum allowed fee values.',
  setterName: 'set_fee_bounds',
  min: CONTRACT_LIMITS.FEE_BOUNDS_MIN,
  max: CONTRACT_LIMITS.FEE_BOUNDS_MAX,
  step: 1,
};

interface FormState {
  maxBatchSize: string;
  minInterval: string;
  maxPauseSeconds: string;
  globalVolumeCap: string;
  feeBoundsMin: string;
  feeBoundsMax: string;
}

const EMPTY_FORM: FormState = {
  maxBatchSize: '',
  minInterval: '',
  maxPauseSeconds: '',
  globalVolumeCap: '',
  feeBoundsMin: '',
  feeBoundsMax: '',
};

function parseNumber(value: string): number | null {
  if (value.trim() === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n;
}

function validateRange(
  value: string,
  min: number,
  max: number,
  label: string,
): string | null {
  const n = parseNumber(value);
  if (n === null) return `${label} must be a number.`;
  if (!Number.isInteger(n)) return `${label} must be a whole number.`;
  if (n < min) return `${label} must be at least ${min}.`;
  if (n > max) return `${label} must be at most ${max}.`;
  return null;
}

export const LimitsPanel: React.FC<LimitsPanelProps> = ({
  adminKey,
  onSign,
  isAdmin,
}) => {
  const [config, setConfig] = useState<ContractConfig | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [selected, setSelected] = useState<SetterKey>('maxBatchSize');
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const { preview, clearPreview } = useTransactionPreview();
  const { submit, isSubmitting } = useTransaction();

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await getContractConfig();
      const cfg: ContractConfig = {
        maxBatchSize: Number(result.maxBatchSize ?? result.max_batch_size ?? 0),
        minInterval: Number(result.minInterval ?? result.min_interval ?? 0),
        maxPauseSeconds: Number(
          result.maxPauseSeconds ?? result.max_pause_seconds ?? 0,
        ),
        globalVolumeCap: Number(
          result.globalVolumeCap ?? result.global_volume_cap ?? 0,
        ),
        feeBoundsMin: Number(
          result.feeBoundsMin ?? result.fee_bounds_min ?? 0,
        ),
        feeBoundsMax: Number(
          result.feeBoundsMax ?? result.fee_bounds_max ?? 0,
        ),
      };
      setConfig(cfg);
      setForm({
        maxBatchSize: String(cfg.maxBatchSize),
        minInterval: String(cfg.minInterval),
        maxPauseSeconds: String(cfg.maxPauseSeconds),
        globalVolumeCap: String(cfg.globalVolumeCap),
        feeBoundsMin: String(cfg.feeBoundsMin),
        feeBoundsMax: String(cfg.feeBoundsMax),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to load contract config.';
      setLoadError(message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const errors = useMemo(() => {
    const result: Partial<Record<keyof FormState, string>> = {};
    for (const field of FIELDS) {
      const value = form[field.key as keyof FormState];
      const err = validateRange(value, field.min, field.max, field.label);
      if (err) result[field.key as keyof FormState] = err;
    }
    const minErr = validateRange(
      form.feeBoundsMin,
      FEE_BOUNDS_FIELD.min,
      FEE_BOUNDS_FIELD.max,
      'Fee bounds min',
    );
    if (minErr) result.feeBoundsMin = minErr;
    const maxErr = validateRange(
      form.feeBoundsMax,
      FEE_BOUNDS_FIELD.min,
      FEE_BOUNDS_FIELD.max,
      'Fee bounds max',
    );
    if (maxErr) result.feeBoundsMax = maxErr;

    if (!result.feeBoundsMin && !result.feeBoundsMax) {
      const min = parseNumber(form.feeBoundsMin);
      const max = parseNumber(form.feeBoundsMax);
      if (min !== null && max !== null && min > max) {
        result.feeBoundsMax = 'Fee bounds max must be greater than or equal to min.';
      }
    }
    return result;
  }, [form]);

  const selectedErrors = useMemo(() => {
    if (selected === 'feeBounds') {
      return [errors.feeBoundsMin, errors.feeBoundsMax].filter(Boolean) as string[];
    }
    const err = errors[selected as keyof FormState];
    return err ? [err] : [];
  }, [errors, selected]);

  const currentValue = useCallback(
    (key: SetterKey): string => {
      if (!config) return '—';
      switch (key) {
        case 'maxBatchSize':
          return String(config.maxBatchSize);
        case 'minInterval':
          return `${config.minInterval}s`;
        case 'maxPauseSeconds':
          return `${config.maxPauseSeconds}s`;
        case 'globalVolumeCap':
          return String(config.globalVolumeCap);
        case 'feeBounds':
          return `${config.feeBoundsMin} – ${config.feeBoundsMax}`;
        default:
          return '—';
      }
    },
    [config],
  );

  const proposedValue = useCallback(
    (key: SetterKey): string => {
      switch (key) {
        case 'maxBatchSize':
          return form.maxBatchSize || '—';
        case 'minInterval':
          return form.minInterval ? `${form.minInterval}s` : '—';
        case 'maxPauseSeconds':
          return form.maxPauseSeconds ? `${form.maxPauseSeconds}s` : '—';
        case 'globalVolumeCap':
          return form.globalVolumeCap || '—';
        case 'feeBounds':
          return `${form.feeBoundsMin || '—'} – ${form.feeBoundsMax || '—'}`;
        default:
          return '—';
      }
    },
    [form],
  );

  const handleChange = (field: keyof FormState, value: string) => {
    setForm((prev) => ({ ...prev, [field]: value }));
    setSubmitError(null);
    setSuccessMessage(null);
    clearPreview();
  };

  const handleSelect = (key: SetterKey) => {
    setSelected(key);
    setSubmitError(null);
    setSuccessMessage(null);
    clearPreview();
  };

  const buildArgs = useCallback((): (number | string)[] | null => {
    if (selected === 'feeBounds') {
      const min = parseNumber(form.feeBoundsMin);
      const max = parseNumber(form.feeBoundsMax);
      if (min === null || max === null) return null;
      return [min, max];
    }
    const value = parseNumber(form[selected as keyof FormState]);
    if (value === null) return null;
    return [value];
  }, [form, selected]);

  const selectedField = useMemo(() => {
    if (selected === 'feeBounds') return FEE_BOUNDS_FIELD;
    return FIELDS.find((f) => f.key === selected) ?? FIELDS[0];
  }, [selected]);

  const handlePreview = useCallback(() => {
    setSubmitError(null);
    setSuccessMessage(null);
    if (selectedErrors.length > 0) {
      setSubmitError(selectedErrors[0]);
      return;
    }
    const args = buildArgs();
    if (!args) {
      setSubmitError('Please enter valid values before previewing.');
      return;
    }
    preview({
      contractId: adminKey,
      method: selectedField.setterName,
      args,
    });
  }, [adminKey, buildArgs, preview, selectedErrors, selectedField.setterName]);

  const handleSubmit = useCallback(async () => {
    setSubmitError(null);
    setSuccessMessage(null);
    if (!isAdmin) {
      setSubmitError('Only admin wallets can submit limit changes.');
      return;
    }
    if (selectedErrors.length > 0) {
      setSubmitError(selectedErrors[0]);
      return;
    }
    const args = buildArgs();
    if (!args) {
      setSubmitError('Please enter valid values before submitting.');
      return;
    }
    try {
      const result = await submit({
        contractId: adminKey,
        method: selectedField.setterName,
        args,
        onSign,
      });
      if (result && typeof result === 'object' && 'error' in result && result.error) {
        setSubmitError(String(result.error));
        return;
      }
      setSuccessMessage(
        `${selectedField.label} updated successfully.`,
      );
      clearPreview();
      await loadConfig();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Failed to submit transaction.';
      setSubmitError(message);
    }
  }, [
    adminKey,
    buildArgs,
    clearPreview,
    isAdmin,
    loadConfig,
    onSign,
    selectedErrors,
    selectedField.label,
    selectedField.setterName,
    submit,
  ]);

  if (loading) {
    return (
      <div className="limits-panel" data-testid="limits-panel-loading">
        <p>Loading protocol limits…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="limits-panel" data-testid="limits-panel-error">
        <p role="alert">Unable to load protocol limits: {loadError}</p>
        <button type="button" onClick={() => void loadConfig()}>
          Retry
        </button>
      </div>
    );
  }

  const disabled = !isAdmin || isSubmitting;

  return (
    <div className="limits-panel" data-testid="limits-panel">
      <h2>Protocol Limits &amp; Fee Bounds</h2>
      {!isAdmin && (
        <p className="limits-panel__notice" role="status">
          Connect an admin wallet to modify protocol limits.
        </p>
      )}

      <div className="limits-panel__fields">
        {FIELDS.map((field) => {
          const formKey = field.key as keyof FormState;
          const err = errors[formKey];
          const isSelected = selected === field.key;
          return (
            <div
              key={field.key}
              className={`limits-panel__field${isSelected ? ' is-selected' : ''}`}
            >
              <label htmlFor={`limit-${field.key}`}>
                <input
                  type="radio"
                  name="limit-setter"
                  checked={isSelected}
                  onChange={() => handleSelect(field.key)}
                  disabled={disabled}
                  aria-label={`Select ${field.label}`}
                />
                {field.label}
              </label>
              <p className="limits-panel__description">{field.description}</p>
              <input
                id={`limit-${field.key}`}
                type="number"
                value={form[formKey]}
                min={field.min}
                max={field.max}
                step={field.step}
                disabled={disabled}
                onChange={(e) => handleChange(formKey, e.target.value)}
                aria-invalid={Boolean(err)}
                aria-describedby={err ? `limit-${field.key}-error` : undefined}
              />
              <span className="limits-panel__bounds">
                Allowed: {field.min} – {field.max}
                {field.unit ? ` ${field.unit}` : ''}
              </span>
              {err && (
                <span
                  id={`limit-${field.key}-error`}
                  className="limits-panel__error"
                  role="alert"
                >
                  {err}
                </span>
              )}
              <div className="limits-panel__compare">
                <span>Current: {currentValue(field.key)}</span>
                <span>Proposed: {proposedValue(field.key)}</span>
              </div>
            </div>
          );
        })}

        <div
          className={`limits-panel__field${
            selected === 'feeBounds' ? ' is-selected' : ''
          }`}
        >
          <label>
            <input
              type="radio"
              name="limit-setter"
              checked={selected === 'feeBounds'}
              onChange={() => handleSelect('feeBounds')}
              disabled={disabled}
              aria-label="Select Fee Bounds"
            />
            {FEE_BOUNDS_FIELD.label}
          </label>
          <p className="limits-panel__description">
            {FEE_BOUNDS_FIELD.description}
          </p>
          <div className="limits-panel__fee-bounds">
            <div>
              <label htmlFor="limit-feeBoundsMin">Min</label>
              <input
                id="limit-feeBoundsMin"
                type="number"
                value={form.feeBoundsMin}
                min={FEE_BOUNDS_FIELD.min}
                max={FEE_BOUNDS_FIELD.max}
                step={FEE_BOUNDS_FIELD.step}
                disabled={disabled}
                onChange={(e) => handleChange('feeBoundsMin', e.target.value)}
                aria-invalid={Boolean(errors.feeBoundsMin)}
                aria-describedby={
                  errors.feeBoundsMin ? 'limit-feeBoundsMin-error' : undefined
                }
              />
              {errors.feeBoundsMin && (
                <span
                  id="limit-feeBoundsMin-error"
                  className="limits-panel__error"
                  role="alert"
                >
                  {errors.feeBoundsMin}
                </span>
              )}
            </div>
            <div>
              <label htmlFor="limit-feeBoundsMax">Max</label>
              <input
                id="limit-feeBoundsMax"
                type="number"
                value={form.feeBoundsMax}
                min={FEE_BOUNDS_FIELD.min}
                max={FEE_BOUNDS_FIELD.max}
                step={FEE_BOUNDS_FIELD.step}
                disabled={disabled}
                onChange={(e) => handleChange('feeBoundsMax', e.target.value)}
                aria-invalid={Boolean(errors.feeBoundsMax)}
                aria-describedby={
                  errors.feeBoundsMax ? 'limit-feeBoundsMax-error' : undefined
                }
              />
              {errors.feeBoundsMax && (
                <span
                  id="limit-feeBoundsMax-error"
                  className="limits-panel__error"
                  role="alert"
                >
                  {errors.feeBoundsMax}
                </span>
              )}
            </div>
          </div>
          <span className="limits-panel__bounds">
            Allowed: {FEE_BOUNDS_FIELD.min} – {FEE_BOUNDS_FIELD.max}
          </span>
          <div className="limits-panel__compare">
            <span>Current: {currentValue('feeBounds')}</span>
            <span>Proposed: {proposedValue('feeBounds')}</span>
          </div>
        </div>
      </div>

      <div className="limits-panel__summary" data-testid="limits-panel-summary">
        <h3>Change Preview</h3>
        <p>
          <strong>{selectedField.setterName}</strong>
        </p>
        <p>
          Current: {currentValue(selected)} → Proposed: {proposedValue(selected)}
        </p>
        {preview && (
          <pre className="limits-panel__preview" data-testid="limits-panel-preview">
            {typeof preview === 'string' ? preview : JSON.stringify(preview, null, 2)}
          </pre>
        )}
      </div>

      {submitError && (
        <p className="limits-panel__error" role="alert" data-testid="limits-panel-submit-error">
          {submitError}
        </p>
      )}
      {successMessage && (
        <p className="limits-panel__success" role="status" data-testid="limits-panel-success">
          {successMessage}
        </p>
      )}

      <div className="limits-panel__actions">
        <button
          type="button"
          onClick={handlePreview}
          disabled={disabled || selectedErrors.length > 0}
        >
          Preview Change
        </button>
        <button
          type="button"
          onClick={() => void handleSubmit()}
          disabled={disabled || selectedErrors.length > 0}
        >
          {isSubmitting ? 'Submitting…' : 'Submit Change'}
        </button>
      </div>
    </div>
  );
};

export default LimitsPanel;