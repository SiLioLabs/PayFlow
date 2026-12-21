import React from "react";
import { render, screen, waitFor, fireEvent } from "@testing-library/react";
import { vi, describe, it, expect, beforeEach } from "vitest";

// OperatorAdminPanel tests live in OperatorAdminPanel.test.tsx

vi.mock("../hooks/useAdmin");
vi.mock("../utils/errorReporter", () => ({
  errorReporter: {
    report: vi.fn(),
    captureError: vi.fn(),
  },
}));
vi.mock("../stellar");
vi.mock("../hooks/useSubscription", () => ({
  useSubscription: vi.fn(() => ({
    subscription: null,
    loading: false,
    error: null,
    refresh: vi.fn(),
  })),
}));
vi.mock("../hooks/useTransaction", () => ({
  useTransaction: vi.fn(() => ({
    status: "idle",
    hash: null,
    error: null,
    submit: vi.fn(),
  })),
}));
vi.mock("../hooks/useToast", () => ({
  useToast: vi.fn(() => ({
    toasts: [],
    addToast: vi.fn(),
    removeToast: vi.fn(),
  })),
}));

import { useAdmin } from "../hooks/useAdmin";
import { errorReporter } from "../utils/errorReporter";
import AdminDashboard from "../pages/AdminDashboard";
import * as stellar from "../stellar";


describe("OperatorAdminPanel", () => {
  const submitMock = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useTransaction).mockReturnValue({
      status: "idle",
      hash: null,
      error: null,
      submit: submitMock,
    } as any);
    vi.mocked(stellar.getOperator).mockResolvedValue("GOPERATOR123");
    vi.mocked(stellar.getKeeperTipBps).mockResolvedValue(250);
    vi.mocked(stellar.buildSetOperatorTx).mockResolvedValue("SET_OPERATOR_XDR");
    vi.mocked(stellar.buildClearOperatorTx).mockResolvedValue("CLEAR_OPERATOR_XDR");
    vi.mocked(stellar.buildSetKeeperTipBpsTx).mockResolvedValue("SET_TIP_XDR");
  });

  it("renders the current operator address and keeper tip bps", async () => {
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("GOPERATOR123")).toBeTruthy();
      expect(screen.getByText(/250/)).toBeTruthy();
    });
  });

  it("shows 'Not set' when no operator is configured", async () => {
    vi.mocked(stellar.getOperator).mockResolvedValue(null as any);
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/Not set/i)).toBeTruthy();
    });
  });

  it("rejects an invalid operator address without calling the builder", async () => {
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("GOPERATOR123")).toBeTruthy();
    });

    const input = screen.getByLabelText(/operator address/i);
    fireEvent.change(input, { target: { value: "not-a-valid-address" } });
    fireEvent.click(screen.getByRole("button", { name: /set operator/i }));

    await waitFor(() => {
      expect(screen.getByText(/invalid/i)).toBeTruthy();
    });
    expect(stellar.buildSetOperatorTx).not.toHaveBeenCalled();
  });

  it("rejects an out-of-bounds keeper tip and shows the allowed bounds", async () => {
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/250/)).toBeTruthy();
    });

    const input = screen.getByLabelText(/keeper tip/i);
    fireEvent.change(input, { target: { value: "99999" } });
    fireEvent.click(screen.getByRole("button", { name: /set keeper tip/i }));

    await waitFor(() => {
      expect(screen.getByText(/bounds|between|0/i)).toBeTruthy();
    });
    expect(stellar.buildSetKeeperTipBpsTx).not.toHaveBeenCalled();
  });

  it("builds and submits a set operator transaction", async () => {
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("GOPERATOR123")).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/operator address/i), {
      target: { value: "GNEWOPERATOR456" },
    });
    fireEvent.click(screen.getByRole("button", { name: /set operator/i }));

    await waitFor(() => {
      expect(stellar.buildSetOperatorTx).toHaveBeenCalledWith("GADMIN123", "GNEWOPERATOR456");
      expect(submitMock).toHaveBeenCalledWith("SET_OPERATOR_XDR");
    });
  });

  it("builds and submits a clear operator transaction", async () => {
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("GOPERATOR123")).toBeTruthy();
    });

    fireEvent.click(screen.getByRole("button", { name: /clear operator/i }));

    await waitFor(() => {
      expect(stellar.buildClearOperatorTx).toHaveBeenCalledWith("GADMIN123");
      expect(submitMock).toHaveBeenCalledWith("CLEAR_OPERATOR_XDR");
    });
  });

  it("builds and submits a set keeper tip transaction", async () => {
    render(<OperatorAdminPanel publicKey="GADMIN123" isAdmin onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/250/)).toBeTruthy();
    });

    fireEvent.change(screen.getByLabelText(/keeper tip/i), { target: { value: "500" } });
    fireEvent.click(screen.getByRole("button", { name: /set keeper tip/i }));

    await waitFor(() => {
      expect(stellar.buildSetKeeperTipBpsTx).toHaveBeenCalledWith("GADMIN123", 500);
      expect(submitMock).toHaveBeenCalledWith("SET_TIP_XDR");
    });
  });

  it("disables controls when isAdmin is false", async () => {
    render(<OperatorAdminPanel publicKey="GUSER456" isAdmin={false} onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /set operator/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /clear operator/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /set keeper tip/i })).toBeDisabled();
    });
  });
});

let shouldThrowInProtocolFee = false;

vi.mock("../components/ProtocolFeePanel", () => ({
  default: () => {
    if (shouldThrowInProtocolFee) {
      throw new Error("SECRET_RAW_PROTOCOL_FEE_ERROR");
    }
    return <div>Protocol Fee</div>;
  },
}));

describe("AdminDashboard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    shouldThrowInProtocolFee = false;
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: null,
      isAdmin: true,
      isPendingAdmin: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });
  });

  it("renders the admin dashboard heading", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Admin Dashboard")).toBeTruthy();
    });
  });

  it("renders the subscription repair section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Subscription Repair")).toBeTruthy();
    });
  });

  it("renders the batch pause section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Batch Pause Subscriptions")).toBeTruthy();
    });
  });

  it("renders the protocol fee section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Protocol Fee")).toBeTruthy();
    });
  });

  it("renders the batch whitelist section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Batch Whitelist Management")).toBeTruthy();
    });
  });

  it("renders the admin transfer section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Admin Transfer")).toBeTruthy();
    });
  });

  it("renders the protocol limits section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Protocol Limits")).toBeTruthy();
    });
  });

  it("shows authorized admin status message", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText(/Authorized as contract admin/)).toBeTruthy();
    });
  });

  it("shows pending admin status message when wallet is pending admin", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: "GPENDING456",
      isAdmin: false,
      isPendingAdmin: true,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GPENDING456" onSign={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/Pending admin — accept the transfer/)).toBeTruthy();
    });
  });

  it("shows read-only guidance for non-admin wallets", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: null,
      isAdmin: false,
      isPendingAdmin: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GUSER456" onSign={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByText(/Diagnostic tools are available in read-only mode/)).toBeTruthy();
    });
  });

  it("shows admin access required alerts for non-admin wallets on batch sections", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: null,
      isAdmin: false,
      isPendingAdmin: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GUSER456" onSign={vi.fn()} />);

    await waitFor(() => {
      const alerts = screen.getAllByRole("alert");
      expect(alerts.length).toBeGreaterThanOrEqual(2);
    });
  });

  it("shows loading spinner while admin status is loading", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: null,
      pendingAdminAddress: null,
      isAdmin: false,
      isPendingAdmin: false,
      loading: true,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    expect(screen.getByText(/Loading admin context/)).toBeTruthy();
  });

  it("batch pause panel submit is disabled for non-admin", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: null,
      isAdmin: false,
      isPendingAdmin: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GUSER456" onSign={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /pause subscriptions/i })).toBeDisabled();
    });
  });

  it("whitelist submit is disabled for non-admin", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: null,
      isAdmin: false,
      isPendingAdmin: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GUSER456" onSign={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /add to whitelist/i })).toBeDisabled();
    });
  });

  it("renders the operator and keeper tip section", async () => {
    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);
    await waitFor(() => {
      expect(screen.getByText("Operator & Keeper Tip")).toBeTruthy();
    });
  });

  it("disables operator and keeper tip actions for non-admin wallets", async () => {
  it("limits panel actions are disabled for non-admin", async () => {
    vi.mocked(useAdmin).mockReturnValue({
      adminAddress: "GADMIN123",
      pendingAdminAddress: null,
      isAdmin: false,
      isPendingAdmin: false,
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    render(<AdminDashboard publicKey="GUSER456" onSign={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /set operator/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /clear operator/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /set keeper tip/i })).toBeDisabled();
    });
      expect(screen.getByText("Protocol Limits")).toBeTruthy();
    });

    const limitsButtons = screen.getAllByRole("button", { name: /update|apply|submit/i });
    expect(limitsButtons.length).toBeGreaterThan(0);
    limitsButtons.forEach((button) => {
      expect(button).toBeDisabled();
    });
  it("isolates a thrown error in one admin panel with a retryable fallback", async () => {
    const consoleErrorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    shouldThrowInProtocolFee = true;

    render(<AdminDashboard publicKey="GADMIN123" onSign={vi.fn()} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /try again/i })).toBeTruthy();
    });

    // Raw error text must not be exposed in the fallback
    expect(screen.queryByText(/SECRET_RAW_PROTOCOL_FEE_ERROR/)).toBeNull();

    // Other admin panels remain usable
    expect(screen.getByText("Subscription Repair")).toBeTruthy();
    expect(screen.getByText("Batch Pause Subscriptions")).toBeTruthy();
    expect(screen.getByText("Batch Whitelist Management")).toBeTruthy();
    expect(screen.getByText("Admin Transfer")).toBeTruthy();

    // Error reported exactly once
    const reportCalls =
      vi.mocked(errorReporter.report).mock.calls.length +
      vi.mocked(errorReporter.captureError).mock.calls.length;
    expect(reportCalls).toBe(1);

    // Retry resets the section state
    shouldThrowInProtocolFee = false;
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));

    await waitFor(() => {
      expect(screen.getByText("Protocol Fee")).toBeTruthy();
    });

    consoleErrorSpy.mockRestore();
  });
});
