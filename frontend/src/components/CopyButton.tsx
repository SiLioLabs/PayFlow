// CopyButton: copies a Stellar address to clipboard with a 200ms fade-in checkmark feedback (#56)
import React from "react";
import { useClipboard } from "../hooks/useClipboard";
import { useI18n } from "../i18n";

interface Props {
  text: string;
  ariaLabel?: string;
}

function CopyIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      className="fade-in"
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

function ErrorIcon() {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </svg>
  );
}

export default function CopyButton({ text, ariaLabel }: Props) {
  const { copied, error, copy } = useClipboard();
  const { t } = useI18n();

  const label = ariaLabel ?? t("common.copy.address");

  return (
    <button
      className="btn-secondary copy-btn"
      onClick={() => copy(text)}
      title={
        copied
          ? t("common.copy.copied")
          : error
            ? t("common.copy.failed")
            : t("common.copy.toClipboard")
      }
      aria-label={label}
    >
      {error ? <ErrorIcon /> : copied ? <CheckIcon /> : <CopyIcon />}
    </button>
  );
}