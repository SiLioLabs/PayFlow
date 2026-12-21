export interface Subscription {
  id?: number;
  merchant: string;
  amount: string;
  interval: number;
  last_charged: number;
  active: boolean;
  paused: boolean;
  trial_duration?: number;
  label?: string;
  terms?: SubscriptionTerms | null;
}

export interface SubscriptionTerms {
  max_cycles: number | null;
  end_at: number | null;
  charges_made: number;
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
/** Semantic version reported by the contract's `get_version`. */
export interface ContractVersion {
  major: number;
  minor: number;
  patch: number;
}

/** Result of comparing the contract version against the UI's supported range. */
export type ContractVersionCompatibility =
  | 'compatible'
  | 'minor-mismatch'
  | 'incompatible-major';

/** Parsed contract version together with the raw string returned by the contract. */
export interface ContractVersionInfo extends ContractVersion {
  raw: string;
}