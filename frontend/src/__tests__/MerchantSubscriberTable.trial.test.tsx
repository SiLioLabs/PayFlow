/**
 * Trial extension in MerchantSubscriberTable (Issue #1621).
 *
 * Covers the exported input helpers (bounds mirroring `contract/src/trial.rs`)
 * and the per-row action: when it appears, how the confirm modal validates the
 * bound, and the `extend_trial` sign flow.
 */
import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";

import MerchantSubscriberTable, {
  parseTrialExtensionDays,
  trialExtensionError,
} from "../components/MerchantSubscriberTable";
import type { MerchantSubscriber } from "../stellar";
import { formatDateTimeShort } from "../utils/format";
import { SECONDS_PER_DAY } from "../constants";

// Mock CopyButton so it doesn't need clipboard access in tests
vi.mock("../components/CopyButton", () => ({
  default: ({ text }: { text: string }) => <button data-testid={`copy-${text}`}>Copy</button>,
}));

const { mockBuildExtendTrialTx, mockGetTrialEnd, mockSimulateTransactionPreview } = vi.hoisted(
  () => ({
    mockBuildExtendTrialTx: vi.fn(),
    mockGetTrialEnd: vi.fn(),
    mockSimulateTransactionPreview: vi.fn(),
  })
);

vi.mock("../stellar", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../stellar")>();
  return {
    ...actual,
    buildExtendTrialTx: mockBuildExtendTrialTx,
    getTrialEnd: mockGetTrialEnd,
    simulateTransactionPreview: mockSimulateTransactionPreview,
  };
});

// ── Test data ──────────────────────────────────────────────────────────────────

const NOW = Math.floor(Date.now() / 1000);
const FUTURE = NOW + 86_400;

const MERCHANT = "GMERCHANT555555555555555555555555555555555555555555555555";
const TRIAL_SUB: MerchantSubscriber = {
  subscriber: "GTRIAL77777777777777777777777777777777777777777777777777",
  amount: "100000000",
  interval: 2_592_000,
  lastCharged: NOW - 2_592_000,
  nextChargeAt: FUTURE,
};

const BENIGN_PREVIEW = {
  feeStroops: 100,
  feeXlm: "0.0000100",
  errorCode: null,
  errorMessage: null,
  overrideAllowed: false,
  blockSigning: false,
  rpcError: null,
};

const renderTable = (onExtended?: (sub: MerchantSubscriber, newTrialEnd: number) => void) =>
  render(
    <MerchantSubscriberTable
      subscribers={[TRIAL_SUB]}
      merchantKey={MERCHANT}
      onSign={mockOnSign}
      onExtended={onExtended}
    />
  );

const futureTrialEnd = (secondsAhead: number) => BigInt(NOW + secondsAhead);

// Signing is the assertion that matters: `buildExtendTrialTx` is also used by
// the confirm modal's pre-sign simulation preview, so those calls are expected
// while the modal is open.
const mockOnSign = vi.fn();

// ── parseTrialExtensionDays ───────────────────────────────────────────────────

describe("parseTrialExtensionDays", () => {
  it("parses a plain whole-day count", () => {
    expect(parseTrialExtensionDays("7")).toBe(7);
  });

  it("trims surrounding whitespace", () => {
    expect(parseTrialExtensionDays("  30  ")).toBe(30);
  });

  it("accepts zero (rejected later by trialExtensionError)", () => {
    expect(parseTrialExtensionDays("0")).toBe(0);
  });

  it("rejects empty input", () => {
    expect(parseTrialExtensionDays("")).toBeNull();
    expect(parseTrialExtensionDays("   ")).toBeNull();
  });

  it("rejects decimals, negatives and text", () => {
    expect(parseTrialExtensionDays("1.5")).toBeNull();
    expect(parseTrialExtensionDays("-1")).toBeNull();
    expect(parseTrialExtensionDays("abc")).toBeNull();
  });
});

// ── trialExtensionError (contract bounds) ─────────────────────────────────────

describe("trialExtensionError", () => {
  const nowSec = 1_700_000_000;

  it("asks for whole days when the input does not parse", () => {
    expect(trialExtensionError("", null, nowSec)).toBe("Enter the extension in whole days.");
    expect(trialExtensionError("1.5", null, nowSec)).toBe("Enter the extension in whole days.");
  });

  it("requires at least one day", () => {
    expect(trialExtensionError("0", null, nowSec)).toBe("Trial extension must be at least 1 day.");
  });

  it("rejects more than 90 days (MAX_TRIAL_EXTENSION, error 48)", () => {
    expect(trialExtensionError("91", null, nowSec)).toBe(
      "Trial extension cannot exceed 90 days (error 48)."
    );
  });

  it("accepts exactly 90 days with no trial end recorded", () => {
    expect(trialExtensionError("90", null, nowSec)).toBeNull();
  });

  it("rejects when the new trial end would pass now + 365 days (error 48)", () => {
    const currentTrialEnd = nowSec + 300 * SECONDS_PER_DAY;
    expect(trialExtensionError("90", currentTrialEnd, nowSec)).toBe(
      "New trial end would sit more than 365 days from now (error 48)."
    );
  });

  it("accepts an extension that stays inside the 365-day total cap", () => {
    const currentTrialEnd = nowSec + 10 * SECONDS_PER_DAY;
    expect(trialExtensionError("5", currentTrialEnd, nowSec)).toBeNull();
  });
});

// ── Component: MerchantSubscriberTable trial extension ────────────────────────

describe("MerchantSubscriberTable trial extension (#1621)", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTrialEnd.mockResolvedValue(null);
    mockBuildExtendTrialTx.mockResolvedValue("extend-xdr");
    mockOnSign.mockResolvedValue("extend-hash");
    mockSimulateTransactionPreview.mockResolvedValue(BENIGN_PREVIEW);
  });

  it("does not fetch trial ends without a connected merchant wallet", async () => {
    render(<MerchantSubscriberTable subscribers={[TRIAL_SUB]} />);
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());
    expect(mockGetTrialEnd).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    ).not.toBeInTheDocument();
  });

  it("does not show the action when the contract reports no active trial", async () => {
    renderTable();
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());
    // Effect settles with a null trial end — no action for this row.
    await waitFor(() => expect(mockGetTrialEnd).toHaveBeenCalledWith(TRIAL_SUB.subscriber));
    expect(
      screen.queryByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    ).not.toBeInTheDocument();
  });

  it("does not show the action when the trial already expired", async () => {
    mockGetTrialEnd.mockResolvedValue(BigInt(NOW - 3600));
    renderTable();
    await waitFor(() => expect(screen.getByRole("table")).toBeInTheDocument());
    await waitFor(() => expect(mockGetTrialEnd).toHaveBeenCalled());
    expect(
      screen.queryByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    ).not.toBeInTheDocument();
  });

  it("shows the action while the trial is active", async () => {
    mockGetTrialEnd.mockResolvedValue(futureTrialEnd(3 * 86_400));
    renderTable();
    const button = await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`);
    expect(button).toHaveTextContent("Extend trial");
  });

  it("opens the modal with current and next trial end previews", async () => {
    const trialEnd = NOW + 3 * 86_400;
    mockGetTrialEnd.mockResolvedValue(BigInt(trialEnd));
    renderTable();

    await userEvent.click(
      await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    );

    expect(screen.getByTestId("mst-extend-summary")).toBeInTheDocument();
    expect(screen.getByTestId("mst-trial-current")).toHaveTextContent(
      formatDateTimeShort(new Date(trialEnd * 1000))
    );
    // Default input is 1 day, so the preview is exactly one day ahead.
    expect(screen.getByTestId("mst-trial-next")).toHaveTextContent(
      formatDateTimeShort(new Date((trialEnd + SECONDS_PER_DAY) * 1000))
    );
  });

  it("rejects an extension above the 90-day bound before signing", async () => {
    mockGetTrialEnd.mockResolvedValue(futureTrialEnd(86_400));
    renderTable();

    await userEvent.click(
      await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    );
    const input = screen.getByTestId("mst-extend-days");
    await userEvent.clear(input);
    await userEvent.type(input, "91");

    expect(screen.getByTestId("mst-extend-error")).toHaveTextContent(
      "Trial extension cannot exceed 90 days (error 48)."
    );
    expect(screen.getByTestId("mst-extend-confirm")).toBeDisabled();
    // No preview build and no signature for the out-of-bounds value itself.
    expect(mockBuildExtendTrialTx).not.toHaveBeenCalledWith(
      MERCHANT,
      TRIAL_SUB.subscriber,
      BigInt(91 * SECONDS_PER_DAY)
    );
    expect(mockOnSign).not.toHaveBeenCalled();
  });

  it("rejects an extension that would push the trial end past 365 days from now", async () => {
    mockGetTrialEnd.mockResolvedValue(futureTrialEnd(350 * 86_400));
    renderTable();

    await userEvent.click(
      await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    );
    const input = screen.getByTestId("mst-extend-days");
    await userEvent.clear(input);
    await userEvent.type(input, "20");

    expect(screen.getByTestId("mst-extend-error")).toHaveTextContent(
      "New trial end would sit more than 365 days from now (error 48)."
    );
    expect(screen.getByTestId("mst-extend-confirm")).toBeDisabled();
    expect(mockBuildExtendTrialTx).not.toHaveBeenCalledWith(
      MERCHANT,
      TRIAL_SUB.subscriber,
      BigInt(20 * SECONDS_PER_DAY)
    );
    expect(mockOnSign).not.toHaveBeenCalled();
  });

  it("signs extend_trial with seconds and reports the new trial end", async () => {
    const trialEnd = NOW + 3 * 86_400;
    mockGetTrialEnd.mockResolvedValue(BigInt(trialEnd));
    const onExtended = vi.fn();
    renderTable(onExtended);

    await userEvent.click(
      await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    );
    const input = screen.getByTestId("mst-extend-days");
    await userEvent.clear(input);
    await userEvent.type(input, "5");
    await userEvent.click(screen.getByTestId("mst-extend-confirm"));

    await waitFor(() => {
      expect(mockBuildExtendTrialTx).toHaveBeenCalledWith(
        MERCHANT,
        TRIAL_SUB.subscriber,
        BigInt(5 * SECONDS_PER_DAY)
      );
    });
    await waitFor(() => {
      expect(onExtended).toHaveBeenCalledWith(TRIAL_SUB, trialEnd + 5 * SECONDS_PER_DAY);
    });
    expect(mockOnSign).toHaveBeenCalledWith("extend-xdr");
    // Modal closes and the row action flips to its completed state.
    expect(screen.queryByTestId("mst-extend-summary")).not.toBeInTheDocument();
    expect(screen.getByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)).toHaveTextContent(
      "Trial extended"
    );
  });

  it("surfaces a contract error 48 raised during the sign flow", async () => {
    mockGetTrialEnd.mockResolvedValue(futureTrialEnd(86_400));
    mockBuildExtendTrialTx.mockRejectedValue(new Error("Error(Contract, #48)"));
    renderTable();

    await userEvent.click(
      await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    );
    await userEvent.click(screen.getByTestId("mst-extend-confirm"));

    await waitFor(() => {
      expect(screen.getByTestId("mst-extend-modal-error")).toHaveTextContent(
        "Trial extension exceeds the maximum allowed duration."
      );
    });
    expect(screen.getByTestId("mst-extend-modal-error")).toHaveTextContent(
      "Trial extension failed:"
    );
  });

  it("closes the modal without signing when cancelled", async () => {
    mockGetTrialEnd.mockResolvedValue(futureTrialEnd(86_400));
    renderTable();

    await userEvent.click(
      await screen.findByTestId(`mst-extend-trial-${TRIAL_SUB.subscriber}`)
    );
    await userEvent.click(screen.getByTestId("mst-extend-cancel"));

    expect(screen.queryByTestId("mst-extend-summary")).not.toBeInTheDocument();
    // The open modal may have simulated the preview, but nothing was signed.
    expect(mockOnSign).not.toHaveBeenCalled();
  });
});
