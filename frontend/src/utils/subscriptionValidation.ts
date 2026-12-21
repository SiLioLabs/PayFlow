import type { SubscriptionValidationReport } from "../types";
import { t } from "../i18n";

/**
 * Maps contract violation codes to i18n catalog keys for operator-friendly
 * diagnostic messages.
 */
const VIOLATION_MESSAGE_KEYS: Record<string, string> = {
  missing_renewal_record: "validation.subscription.missingRenewalRecord",
  missing_subscription_record: "validation.subscription.missingSubscriptionRecord",
  missing_charge_history: "validation.subscription.missingChargeHistory",
  invalid_subscription_status: "validation.subscription.invalidSubscriptionStatus",
  corrupted_expiration_timestamp: "validation.subscription.corruptedExpirationTimestamp",
  corrupted_last_charged: "validation.subscription.corruptedLastCharged",
  invalid_state_transition: "validation.subscription.invalidStateTransition",
  corrupted_merchant_reference: "validation.subscription.corruptedMerchantReference",
  corrupted_token_reference: "validation.subscription.corruptedTokenReference",
  corrupted_referrer_reference: "validation.subscription.corruptedReferrerReference",
  schema_version_mismatch: "validation.subscription.schemaVersionMismatch",
  orphaned_metadata: "validation.subscription.orphanedMetadata",
  no_subscription_found: "validation.subscription.noSubscriptionFound",
};

function normalizeKey(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "_")
    .replace(/[^a-z0-9_]/g, "");
}

/** Convert a contract violation code or message into human-readable text. */
export function formatViolation(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return t("validation.subscription.unknownIssue");

  const key = normalizeKey(trimmed);
  if (VIOLATION_MESSAGE_KEYS[key]) {
    return t(VIOLATION_MESSAGE_KEYS[key]);
  }

  // Already human-readable (contains spaces and no snake_case-only pattern)
  if (/\s/.test(trimmed) && !/^[a-z0-9_]+$/.test(trimmed)) {
    return trimmed;
  }

  return trimmed
    .split("_")
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

export function collectValidationMessages(report: {
  violations: string[];
  missingRecords: string[];
  invalidStateTransitions: string[];
  corruptedReferences: string[];
}): string[] {
  const all = [
    ...report.violations,
    ...report.missingRecords,
    ...report.invalidStateTransitions,
    ...report.corruptedReferences,
  ];

  const seen = new Set<string>();
  const messages: string[] = [];

  for (const item of all) {
    const formatted = formatViolation(item);
    if (!seen.has(formatted)) {
      seen.add(formatted);
      messages.push(formatted);
    }
  }

  return messages;
}

export function hasValidationFailures(report: SubscriptionValidationReport): boolean {
  return (
    !report.isValid ||
    report.violations.length > 0 ||
    report.missingRecords.length > 0 ||
    report.invalidStateTransitions.length > 0 ||
    report.corruptedReferences.length > 0
  );
}
