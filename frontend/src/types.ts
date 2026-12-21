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