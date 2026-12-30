import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
  getProtocolLimits: vi.fn(),
  getOperator: vi.fn(),
  getKeeperTipBps: vi.fn(),
  buildSetMaxBatchSizeTx: vi.fn(),
  buildSetMinIntervalTx: vi.fn(),
  buildSetMaxPauseSecondsTx: vi.fn(),
  buildSetGlobalVolumeCapTx: vi.fn(),
  buildSetOperatorTx: vi.fn(),
  buildSetKeeperTipBpsTx: vi.fn(),
}));
vi.mock("../stellar", () => m);

import LimitsPanel, { validateLimit, parseWhole } from "../components/admin/LimitsPanel";
import OperatorAdminPanel from "../components/admin/OperatorAdminPanel";

const ADMIN = "GDRXE2BQUC3AZNPVFSCEZ76NJ3WWL25FYFK6RGZGIEKWE4SOOHSUJUJ";
const OTHER = "GARWT7ZMBP23JGTISGFVDSX55SC3LMAAD5PSFBYTS3EDTMDNY4XHW3SZ";

describe("validateLimit mirrors the contract setters", () => {
  it("accepts and rejects batch sizes at the 1..200 bounds", () => {
    expect(validateLimit("batch", "1")).toBeNull();
    expect(validateLimit("batch", "200")).toBeNull();
    expect(validateLimit("batch", "0")).not.toBeNull();
    expect(validateLimit("batch", "201")).not.toBeNull();
  });
  it("requires positive interval and cap but allows any pause length", () => {
    expect(validateLimit("interval", "0")).not.toBeNull();
    expect(validateLimit("interval", "86400")).toBeNull();
    expect(validateLimit("cap", "0")).not.toBeNull();
    expect(validateLimit("pause", "0")).toBeNull();
  });
  it("rejects non-integers and keeps precision for huge values", () => {
    expect(validateLimit("cap", "1.5")).not.toBeNull();
    expect(validateLimit("cap", "-3")).not.toBeNull();
    expect(validateLimit("cap", "abc")).not.toBeNull();
    expect(parseWhole("170141183460469231731687303715884105727")).toBe(2n ** 127n - 1n);
  });
});

describe("LimitsPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getProtocolLimits.mockResolvedValue({
      maxBatchSize: 50,
      minInterval: 86_400n,
      maxPauseSeconds: 604_800n,
      globalVolumeCap: 1_000_000n,
    });
    m.buildSetMaxBatchSizeTx.mockResolvedValue("BATCH_XDR");
    m.buildSetGlobalVolumeCapTx.mockResolvedValue("CAP_XDR");
  });

  it("shows current values read from the contract", async () => {
    render(<LimitsPanel adminKey={ADMIN} onSign={vi.fn()} isAdmin />);
    await waitFor(() => expect(screen.getByTestId("limit-batch-current").textContent).toBe("50"));
    expect(screen.getByTestId("limit-interval-current").textContent).toBe("86400");
    expect(screen.getByTestId("limit-cap-current").textContent).toBe("1000000");
  });

  it("submits a valid update with the right builder and refreshes", async () => {
    const onSign = vi.fn().mockResolvedValue("HASH");
    render(<LimitsPanel adminKey={ADMIN} onSign={onSign} isAdmin />);
    await waitFor(() => expect(m.getProtocolLimits).toHaveBeenCalledTimes(1));
    fireEvent.change(screen.getByLabelText("Max batch size"), { target: { value: "75" } });
    fireEvent.click(screen.getByRole("button", { name: "Update Max batch size" }));
    await waitFor(() => expect(onSign).toHaveBeenCalledWith("BATCH_XDR"));
    expect(m.buildSetMaxBatchSizeTx).toHaveBeenCalledWith(ADMIN, 75);
    await waitFor(() => expect(screen.getByTestId("limits-status").textContent).toBe("Limit updated."));
    expect(m.getProtocolLimits).toHaveBeenCalledTimes(2);
  });

  it("blocks invalid input before building a transaction", async () => {
    render(<LimitsPanel adminKey={ADMIN} onSign={vi.fn()} isAdmin />);
    fireEvent.change(screen.getByLabelText("Max batch size"), { target: { value: "500" } });
    expect(screen.getByRole("alert").textContent).toContain("between 1 and 200");
    expect(screen.getByRole("button", { name: "Update Max batch size" })).toBeDisabled();
    expect(m.buildSetMaxBatchSizeTx).not.toHaveBeenCalled();
  });

  it("is read-only for non-admin wallets", async () => {
    render(<LimitsPanel adminKey={ADMIN} onSign={vi.fn()} isAdmin={false} />);
    expect(screen.getByLabelText("Max batch size")).toBeDisabled();
    expect(screen.getByText(/Only the contract admin/)).toBeTruthy();
  });

  it("reports a failed transaction", async () => {
    const onSign = vi.fn().mockRejectedValue(new Error("User declined"));
    render(<LimitsPanel adminKey={ADMIN} onSign={onSign} isAdmin />);
    fireEvent.change(screen.getByLabelText("Global hourly volume cap (stroops)"), { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "Update Global hourly volume cap (stroops)" }));
    await waitFor(() => expect(screen.getByTestId("limits-status").textContent).toContain("declined"));
  });
});

describe("OperatorAdminPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    m.getOperator.mockResolvedValue(OTHER);
    m.getKeeperTipBps.mockResolvedValue(250);
    m.buildSetOperatorTx.mockResolvedValue("OP_XDR");
    m.buildSetKeeperTipBpsTx.mockResolvedValue("TIP_XDR");
  });

  it("shows the current operator and tip", async () => {
    render(<OperatorAdminPanel adminKey={ADMIN} onSign={vi.fn()} isAdmin />);
    await waitFor(() => expect(screen.getByTestId("operator-current").textContent).toBe(OTHER));
    expect(screen.getByTestId("keeper-tip-current").textContent).toBe("250 bps");
  });

  it("rejects an invalid operator address and an out-of-range tip without building", async () => {
    render(<OperatorAdminPanel adminKey={ADMIN} onSign={vi.fn()} isAdmin />);
    fireEvent.change(screen.getByLabelText("New operator address"), { target: { value: "nope" } });
    expect(screen.getByRole("button", { name: "Set operator" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/New keeper tip/), { target: { value: "10001" } });
    expect(screen.getByRole("button", { name: "Set keeper tip" })).toBeDisabled();
    expect(m.buildSetOperatorTx).not.toHaveBeenCalled();
    expect(m.buildSetKeeperTipBpsTx).not.toHaveBeenCalled();
  });

  it("sets, clears the operator and sets the tip with the right arguments", async () => {
    const onSign = vi.fn().mockResolvedValue("HASH");
    render(<OperatorAdminPanel adminKey={ADMIN} onSign={onSign} isAdmin />);
    await waitFor(() => expect(m.getOperator).toHaveBeenCalled());

    fireEvent.change(screen.getByLabelText("New operator address"), { target: { value: OTHER } });
    fireEvent.click(screen.getByRole("button", { name: "Set operator" }));
    await waitFor(() => expect(m.buildSetOperatorTx).toHaveBeenCalledWith(ADMIN, OTHER));

    await waitFor(() => expect(screen.getByRole("button", { name: "Clear operator" })).toBeEnabled());
    fireEvent.click(screen.getByRole("button", { name: "Clear operator" }));
    await waitFor(() => expect(m.buildSetOperatorTx).toHaveBeenCalledWith(ADMIN, null));

    fireEvent.change(screen.getByLabelText(/New keeper tip/), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: "Set keeper tip" }));
    await waitFor(() => expect(m.buildSetKeeperTipBpsTx).toHaveBeenCalledWith(ADMIN, 500));
    expect(onSign).toHaveBeenCalledWith("TIP_XDR");
  });

  it("disables every control for non-admin wallets", async () => {
    render(<OperatorAdminPanel adminKey={ADMIN} onSign={vi.fn()} isAdmin={false} />);
    expect(screen.getByRole("button", { name: "Set operator" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Clear operator" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Set keeper tip" })).toBeDisabled();
  });
});
