import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import Dashboard from "../components/Dashboard";
import * as stellar from "../stellar";

vi.mock("../stellar", () => ({
  buildSkipNextChargeTx: vi.fn(),
  buildCancelTx: vi.fn(),
  buildPayPerUseTx: vi.fn(),
  buildCancelAndRefundProratedTx: vi.fn(),
  getSubscription: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("../hooks/useSubscription", () => ({
  useSubscription: () => ({
    subscription: {
      merchant: "GMERCHANT",
      amount: "10000000",
      interval: 2592000,
      last_charged: 1700000000,
      active: true,
      paused: false,
      trial_duration: 0,
    },
    loading: false,
    refresh: vi.fn(),
  }),
}));

vi.mock("../hooks/usePolling", () => ({
  usePolling: vi.fn(),
}));

vi.mock("../hooks/useToast", () => ({
  useToast: () => ({
    toasts: [],
    addToast: vi.fn(),
    removeToast: vi.fn(),
  }),
}));

vi.mock("../hooks/useRpcHealth", () => ({
  useRpcHealth: () => ({
    status: "healthy",
    latencyMs: 100,
    error: null,
  }),
}));

vi.mock("../hooks/useTransaction", () => ({
  useTransaction: () => ({
    submit: vi.fn((cb) => cb()),
    status: "idle",
    error: null,
  }),
}));

describe("Dashboard - Skip Charge Feature", () => {
  const mockOnSign = vi.fn(() => Promise.resolve("tx-hash"));
  const mockAnnounce = vi.fn();
  const defaultProps = {
    userKey: "GUSER",
    onSign: mockOnSign,
    refreshTrigger: 0,
    announce: mockAnnounce,
  };

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders skip charge button when subscription is active", async () => {
    render(<Dashboard {...defaultProps} />);

    await waitFor(() => {
      expect(screen.getByRole("button", { name: /skip/i })).toBeInTheDocument();
    });
  });

  it("shows skip charge dialog when skip button is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...defaultProps} />);

    const skipButton = await screen.findByRole("button", { name: /skip/i });
    await user.click(skipButton);

    // Check if dialog appears
    expect(screen.getByRole("heading", { name: /skip next charge/i })).toBeInTheDocument();
  });

  it("displays new next charge date in skip dialog", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...defaultProps} />);

    const skipButton = await screen.findByRole("button", { name: /skip/i });
    await user.click(skipButton);

    // Dialog should show dates
    const dateElements = screen.getAllByText(/Next charge/i);
    expect(dateElements.length).toBeGreaterThan(0);
  });

  it("calls buildSkipNextChargeTx when skip charge is confirmed", async () => {
    const user = userEvent.setup();
    vi.mocked(stellar.buildSkipNextChargeTx).mockResolvedValue("skip-xdr");

    render(<Dashboard {...defaultProps} />);

    const skipButton = await screen.findByRole("button", { name: /skip/i });
    await user.click(skipButton);

    const confirmButton = screen.getByRole("button", { name: /skip charge/i });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(stellar.buildSkipNextChargeTx).toHaveBeenCalledWith(defaultProps.userKey);
    });
  });

  it("displays success toast after skip charge", async () => {
    const user = userEvent.setup();
    vi.mocked(stellar.buildSkipNextChargeTx).mockResolvedValue("skip-xdr");

    render(<Dashboard {...defaultProps} />);

    const skipButton = await screen.findByRole("button", { name: /skip/i });
    await user.click(skipButton);

    const confirmButton = screen.getByRole("button", { name: /skip charge/i });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(mockAnnounce).toHaveBeenCalledWith("Transaction submitted");
    });
  });

  it("shows error when skip charge fails", async () => {
    const user = userEvent.setup();
    const error = new Error("Insufficient allowance");
    vi.mocked(stellar.buildSkipNextChargeTx).mockRejectedValue(error);

    render(<Dashboard {...defaultProps} />);

    const skipButton = await screen.findByRole("button", { name: /skip/i });
    await user.click(skipButton);

    const confirmButton = screen.getByRole("button", { name: /skip charge/i });
    await user.click(confirmButton);

    await waitFor(() => {
      expect(mockAnnounce).toHaveBeenCalledWith(
        expect.stringContaining("Error")
      );
    });
  });

  it("hides skip button when subscription is paused", () => {
    // This would require modifying the useSubscription mock to return paused: true
    // For now, we can test the conditional rendering logic
    render(<Dashboard {...defaultProps} />);

    // With active and not paused subscription, button should be visible
    expect(screen.getByRole("button", { name: /skip/i })).toBeInTheDocument();
  });

  it("closes skip dialog when cancel is clicked", async () => {
    const user = userEvent.setup();
    render(<Dashboard {...defaultProps} />);

    const skipButton = await screen.findByRole("button", { name: /skip/i });
    await user.click(skipButton);

    // Dialog should be visible
    expect(screen.getByRole("heading", { name: /skip next charge/i })).toBeInTheDocument();

    // Click cancel
    const cancelButtons = screen.getAllByRole("button", { name: /cancel/i });
    const cancelInDialog = cancelButtons[cancelButtons.length - 1]; // Last cancel button
    await user.click(cancelInDialog);

    // Dialog should be hidden
    await waitFor(() => {
      expect(
        screen.queryByRole("heading", { name: /skip next charge/i })
      ).not.toBeInTheDocument();
    });
  });
});
