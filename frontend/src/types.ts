export interface Subscription {
  merchant: string;
  amount: string;
  interval: number;
  last_charged: number;
  active: boolean;
  paused: boolean;
  trial_duration?: number;
  label?: string;
}

export interface ChargeEvent {
  date: Date;
  amount: string;
  txHash: string;
  merchant: string;
}

/** On-chain diagnostic report returned by `validate_subscription`. */
export interface SubscriptionValidationReport {
  isValid: boolean;
  violations: string[];
  missingRecords: string[];
  invalidStateTransitions: string[];
  corruptedReferences: string[];
}

/** Fee bounds expressed in basis points (1 bps = 0.01%). */
export interface FeeBounds {
  minBps: number;
  maxBps: number;
}

/** Protocol-level limits and fee bounds returned by `get_contract_config`. */
export interface ContractConfig {
  maxBatchSize: number;
  minInterval: number;
  maxPauseSeconds: number;
  globalVolumeCap: string;
  feeBounds: FeeBounds;
}