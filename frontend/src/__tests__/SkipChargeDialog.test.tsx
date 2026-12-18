import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import SkipChargeDialog from "../components/SkipChargeDialog";

describe("SkipChargeDialog", () => {
  const defaultProps = {
    currentNextCharge: 1700000000, // Unix timestamp
    subscriptionAmount: "10000000", // 1 XLM in stroops
    subscriptionInterval: 2592000, // 30 days
    onConfirm: vi.fn(),
    onCancel: vi.fn(),
    loading: false,
  };

  it("renders the dialog with title and description", () => {
    render(<SkipChargeDialog {...defaultProps} />);

    expect(screen.getByRole("heading", { name: /skip next charge/i })).toBeInTheDocument();
    expect(
      screen.getByText(/skip one billing cycle to pause charges/i)
    ).toBeInTheDocument();
  });

  it("displays the subscription amount correctly", () => {
    render(<SkipChargeDialog {...defaultProps} />);

    expect(screen.getByText(/1\.00 XLM/)).toBeInTheDocument();
  });

  it("displays billing interval as formatted text", () => {
    render(<SkipChargeDialog {...defaultProps} />);

    // 2592000 seconds = 30 days
    expect(screen.getByText(/30d/)).toBeInTheDocument();
  });

  it("displays current and new next-charge dates", () => {
    render(<SkipChargeDialog {...defaultProps} />);

    const dateLabels = screen.getAllByText(/Next charge/);
    expect(dateLabels.length).toBeGreaterThan(0);
  });

  it("calls onConfirm when skip charge button is clicked", async () => {
    const user = userEvent.setup();
    render(<SkipChargeDialog {...defaultProps} />);

    const skipButton = screen.getByRole("button", { name: /skip charge/i });
    await user.click(skipButton);

    expect(defaultProps.onConfirm).toHaveBeenCalledOnce();
  });

  it("calls onCancel when cancel button is clicked", async () => {
    const user = userEvent.setup();
    render(<SkipChargeDialog {...defaultProps} />);

    const cancelButton = screen.getByRole("button", { name: /cancel/i });
    await user.click(cancelButton);

    expect(defaultProps.onCancel).toHaveBeenCalledOnce();
  });

  it("calls onCancel when escape key is pressed", async () => {
    const user = userEvent.setup();
    render(<SkipChargeDialog {...defaultProps} />);

    await user.keyboard("{Escape}");

    expect(defaultProps.onCancel).toHaveBeenCalledOnce();
  });

  it("disables buttons when loading", () => {
    render(<SkipChargeDialog {...defaultProps} loading={true} />);

    const skipButton = screen.getByRole("button", { name: /processing/i });
    const cancelButton = screen.getByRole("button", { name: /cancel/i });

    expect(skipButton).toBeDisabled();
    expect(cancelButton).toBeDisabled();
  });

  it("displays loading text when loading", () => {
    render(<SkipChargeDialog {...defaultProps} loading={true} />);

    expect(screen.getByRole("button", { name: /processing/i })).toBeInTheDocument();
  });

  it("calculates new next-charge date correctly", () => {
    const currentNextCharge = 1700000000;
    const interval = 2592000; // 30 days
    const expectedNewDate = currentNextCharge + interval;

    render(
      <SkipChargeDialog
        currentNextCharge={currentNextCharge}
        subscriptionAmount="10000000"
        subscriptionInterval={interval}
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    // The new date should be interval seconds after current next charge
    const newDateText = new Date(expectedNewDate * 1000).toLocaleString();
    expect(screen.getByText(newDateText)).toBeInTheDocument();
  });

  it("formats different interval lengths correctly", () => {
    const { rerender } = render(
      <SkipChargeDialog
        currentNextCharge={1700000000}
        subscriptionAmount="10000000"
        subscriptionInterval={86400} // 1 day
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/1d/)).toBeInTheDocument();

    // Test weekly
    rerender(
      <SkipChargeDialog
        currentNextCharge={1700000000}
        subscriptionAmount="10000000"
        subscriptionInterval={604800} // 7 days
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/1w/)).toBeInTheDocument();

    // Test monthly
    rerender(
      <SkipChargeDialog
        currentNextCharge={1700000000}
        subscriptionAmount="10000000"
        subscriptionInterval={2592000} // 30 days
        onConfirm={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(screen.getByText(/1mo/)).toBeInTheDocument();
  });

  it("does not close when clicking inside the modal", async () => {
    const user = userEvent.setup();
    const { getByText } = render(<SkipChargeDialog {...defaultProps} />);

    const modalContent = getByText(/skip one billing cycle/i);
    await user.click(modalContent);

    expect(defaultProps.onCancel).not.toHaveBeenCalled();
  });

  it("closes when clicking the overlay", async () => {
    const user = userEvent.setup();
    render(<SkipChargeDialog {...defaultProps} />);

    // Click the overlay (the outer div)
    const overlay = document.querySelector(".modal-overlay") as HTMLElement;
    await user.click(overlay);

    expect(defaultProps.onCancel).toHaveBeenCalledOnce();
  });
});
