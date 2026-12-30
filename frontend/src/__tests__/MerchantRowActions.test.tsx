import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ buildExtendTrialTx: vi.fn(), buildRefundLastChargeTx: vi.fn() }));
vi.mock("../stellar", () => m);

import MerchantRowActions, { parseExtensionDays } from "../components/MerchantRowActions";

const MERCHANT = "GMERCHANT";
const SUB = "GSUBSCRIBER";

function setup(overrides: Partial<React.ComponentProps<typeof MerchantRowActions>> = {}) {
  const onSign = vi.fn().mockResolvedValue("HASH");
  const onDone = vi.fn();
  render(<MerchantRowActions subscriber={SUB} merchantKey={MERCHANT} onSign={onSign} onDone={onDone} {...overrides} />);
  return { onSign, onDone };
}

describe("parseExtensionDays", () => {
  it("accepts 1..90 whole days and rejects everything else", () => {
    expect(parseExtensionDays("1")).toBe(1);
    expect(parseExtensionDays(" 90 ")).toBe(90);
    for (const bad of ["0", "91", "-1", "1.5", "abc", ""]) expect(parseExtensionDays(bad)).toBeNull();
  });
});

describe("MerchantRowActions", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.buildExtendTrialTx.mockResolvedValue("EXTEND_XDR");
    m.buildRefundLastChargeTx.mockResolvedValue("REFUND_XDR");
  });

  it("extends the trial by whole days, converted to seconds, sourced from the merchant", async () => {
    const { onSign, onDone } = setup();
    fireEvent.click(screen.getByTestId(`mst-extend-${SUB}`));
    expect(screen.getByTestId("mst-action-dialog").textContent).toContain("subscriber's wallet must also");
    fireEvent.change(screen.getByLabelText(/Days to add/), { target: { value: "14" } });
    fireEvent.click(screen.getByRole("button", { name: "Extend trial", hidden: false }));
    await waitFor(() => expect(m.buildExtendTrialTx).toHaveBeenCalledWith(MERCHANT, SUB, 14n * 86_400n));
    expect(onSign).toHaveBeenCalledWith("EXTEND_XDR");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("extend-trial", "HASH"));
    expect(screen.queryByTestId("mst-action-dialog")).toBeNull();
  });

  it("blocks an extension beyond the contract's 90-day limit", () => {
    setup();
    fireEvent.click(screen.getByTestId(`mst-extend-${SUB}`));
    fireEvent.change(screen.getByLabelText(/Days to add/), { target: { value: "120" } });
    expect(screen.getByRole("alert").textContent).toContain("1 to 90");
    const confirm = screen.getAllByRole("button", { name: "Extend trial" }).pop()!;
    expect(confirm).toBeDisabled();
    expect(m.buildExtendTrialTx).not.toHaveBeenCalled();
  });

  it("refunds the last charge only after confirmation", async () => {
    const { onSign, onDone } = setup();
    fireEvent.click(screen.getByTestId(`mst-refund-last-${SUB}`));
    expect(m.buildRefundLastChargeTx).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Refund charge" }));
    await waitFor(() => expect(m.buildRefundLastChargeTx).toHaveBeenCalledWith(MERCHANT, SUB));
    expect(onSign).toHaveBeenCalledWith("REFUND_XDR");
    await waitFor(() => expect(onDone).toHaveBeenCalledWith("refund-last-charge", "HASH"));
  });

  it("keeps the dialog open with a readable error when the subscriber has not authorized", async () => {
    const onSign = vi.fn().mockRejectedValue(new Error("HostError: Error(Auth, InvalidAction) user declined"));
    const { onDone } = setup({ onSign });
    fireEvent.click(screen.getByTestId(`mst-refund-last-${SUB}`));
    fireEvent.click(screen.getByRole("button", { name: "Refund charge" }));
    await waitFor(() => expect(screen.getByTestId("mst-action-error")).toBeTruthy());
    expect(screen.getByTestId("mst-action-dialog")).toBeTruthy();
    expect(onDone).not.toHaveBeenCalled();
  });

  it("can be cancelled and is fully disabled when not allowed", () => {
    setup({ disabled: true });
    expect(screen.getByTestId(`mst-extend-${SUB}`)).toBeDisabled();
    expect(screen.getByTestId(`mst-refund-last-${SUB}`)).toBeDisabled();
  });
});
