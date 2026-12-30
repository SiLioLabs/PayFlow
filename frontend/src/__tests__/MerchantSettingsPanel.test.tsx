import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getMerchantFeeRecipient: vi.fn(),
  getMerchantMaxPerUse: vi.fn(),
  buildSetMerchantFeeRecipientTx: vi.fn(),
  buildSetMerchantMaxPerUseTx: vi.fn(),
}));
vi.mock("../stellar", () => m);

import MerchantSettingsPanel, { parseMaxPerUse } from "../components/MerchantSettingsPanel";

const MERCHANT = "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ";
const RECIPIENT = "GARWT7ZMBP23JGTISGFVDSX55SC3LMAAD5PSFBYTS3EDTMDNY4XHW3SZ";

describe("parseMaxPerUse", () => {
  it("accepts positive whole stroop amounts up to the contract cap", () => {
    expect(parseMaxPerUse("1")).toBe(1n);
    expect(parseMaxPerUse(" 10000000 ")).toBe(10_000_000n);
    expect(parseMaxPerUse("9000000000000000")).toBe(9_000_000_000_000_000n);
  });
  it("rejects zero, negatives, decimals, text and values over the cap", () => {
    for (const bad of ["0", "-1", "1.5", "abc", "", "9000000000000001"]) {
      expect(parseMaxPerUse(bad)).toBeNull();
    }
  });
});

describe("MerchantSettingsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getMerchantFeeRecipient.mockResolvedValue(null);
    m.getMerchantMaxPerUse.mockResolvedValue(null);
    m.buildSetMerchantFeeRecipientTx.mockResolvedValue("RECIPIENT_XDR");
    m.buildSetMerchantMaxPerUseTx.mockResolvedValue("MAX_XDR");
  });

  it("shows unset values and the current ones once loaded", async () => {
    m.getMerchantFeeRecipient.mockResolvedValue(RECIPIENT);
    m.getMerchantMaxPerUse.mockResolvedValue(20_000_000n);
    render(<MerchantSettingsPanel merchantKey={MERCHANT} onSign={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId("merchant-fee-recipient").textContent).toBe(RECIPIENT));
    expect(screen.getByTestId("merchant-max-per-use").textContent).toContain("2.0");
  });

  it("updates the fee recipient with the merchant as signer", async () => {
    const onSign = vi.fn().mockResolvedValue("HASH");
    render(<MerchantSettingsPanel merchantKey={MERCHANT} onSign={onSign} />);
    fireEvent.change(screen.getByLabelText("New fee recipient"), { target: { value: RECIPIENT } });
    fireEvent.click(screen.getByRole("button", { name: "Update fee recipient" }));
    await waitFor(() => expect(onSign).toHaveBeenCalledWith("RECIPIENT_XDR"));
    expect(m.buildSetMerchantFeeRecipientTx).toHaveBeenCalledWith(MERCHANT, RECIPIENT);
    await waitFor(() => expect(screen.getByTestId("merchant-settings-status").textContent).toBe("Fee recipient updated."));
  });

  it("updates the pay-per-use maximum", async () => {
    const onSign = vi.fn().mockResolvedValue("HASH");
    render(<MerchantSettingsPanel merchantKey={MERCHANT} onSign={onSign} />);
    fireEvent.change(screen.getByLabelText("New maximum (stroops)"), { target: { value: "5000000" } });
    fireEvent.click(screen.getByRole("button", { name: "Update maximum" }));
    await waitFor(() => expect(m.buildSetMerchantMaxPerUseTx).toHaveBeenCalledWith(MERCHANT, 5_000_000n));
    expect(onSign).toHaveBeenCalledWith("MAX_XDR");
  });

  it("blocks invalid input without building a transaction", () => {
    render(<MerchantSettingsPanel merchantKey={MERCHANT} onSign={vi.fn()} />);
    fireEvent.change(screen.getByLabelText("New fee recipient"), { target: { value: "not-an-address" } });
    fireEvent.change(screen.getByLabelText("New maximum (stroops)"), { target: { value: "0" } });
    expect(screen.getByRole("button", { name: "Update fee recipient" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Update maximum" })).toBeDisabled();
    expect(m.buildSetMerchantFeeRecipientTx).not.toHaveBeenCalled();
    expect(m.buildSetMerchantMaxPerUseTx).not.toHaveBeenCalled();
  });

  it("is disabled while the contract is paused", () => {
    render(<MerchantSettingsPanel merchantKey={MERCHANT} onSign={vi.fn()} disabled />);
    expect(screen.getByLabelText("New fee recipient")).toBeDisabled();
    expect(screen.getByLabelText("New maximum (stroops)")).toBeDisabled();
  });

  it("shows a readable error when signing fails", async () => {
    const onSign = vi.fn().mockRejectedValue(new Error("User declined"));
    render(<MerchantSettingsPanel merchantKey={MERCHANT} onSign={onSign} />);
    fireEvent.change(screen.getByLabelText("New maximum (stroops)"), { target: { value: "100" } });
    fireEvent.click(screen.getByRole("button", { name: "Update maximum" }));
    await waitFor(() => expect(screen.getByTestId("merchant-settings-status").textContent).toContain("declined"));
  });
});
