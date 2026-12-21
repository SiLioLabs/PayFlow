import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import PayPerUseForm from "../components/PayPerUseForm";
import { formatAmount } from "../utils/format";

const mockBuildPayPerUseWithNonce = vi.fn();
const mockEnqueueTx = vi.fn();

vi.mock("../services/txQueue", () => ({
  enqueueTx: (...args: unknown[]) => mockEnqueueTx(...args),
}));

vi.mock("../services/contractClient", () => ({
  buildPayPerUseWithNonce: (...args: unknown[]) => mockBuildPayPerUseWithNonce(...args),
}));

vi.mock("../hooks/useAmountDisplay", () => ({
  useAmountDisplay: () => ({
    displayCurrentAmount: (v: bigint) => `${formatAmount(v, 7)} XLM`,
    unit: "XLM" as const,
    setUnit: vi.fn(),
  }),
}));

describe("PayPerUseForm accessibility and single validation source (Issue #1261, #1262, #1263)", () => {
  const onPay = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("gives the amount input and recipient input clear accessible names", () => {
    render(<PayPerUseForm onPay={onPay} loading={false} />);

    const amountInput = screen.getByRole("spinbutton", { name: /amount/i });
    expect(amountInput).toBeInTheDocument();
    expect(amountInput).toHaveAttribute("id", "ppu-amount-input");

    const recipientInput = screen.getByRole("textbox", { name: /recipient address/i });
    expect(recipientInput).toBeInTheDocument();
    expect(recipientInput).toHaveAttribute("id", "ppu-recipient-input");
  });

  it("renders exactly one error node when amount input is invalid", async () => {
    render(<PayPerUseForm onPay={onPay} loading={false} />);

    const amountInput = screen.getByRole("spinbutton", { name: /amount/i });

    // Enter a negative amount to trigger validation failure
    await userEvent.type(amountInput, "-5");

    // Check that exactly one error element is rendered in the DOM
    const errors = screen.getAllByText(/Must be a positive number/i);
    expect(errors).toHaveLength(1);

    const errorEl = errors[0];
    expect(errorEl).toHaveAttribute("id", "ppu-amount-error");
    expect(errorEl).toHaveAttribute("role", "alert");
    expect(errorEl).toHaveAttribute("data-testid", "ppu-amount-error");

    // Verify aria attributes on the input
    expect(amountInput).toHaveAttribute("aria-invalid", "true");
    expect(amountInput).toHaveAttribute("aria-describedby", "ppu-amount-error");
  });

  it("clears error and removes aria-invalid when amount becomes valid", async () => {
    render(<PayPerUseForm onPay={onPay} loading={false} />);

    const amountInput = screen.getByRole("spinbutton", { name: /amount/i });

    await userEvent.type(amountInput, "-5");
    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(amountInput).toHaveAttribute("aria-invalid", "true");

    await userEvent.clear(amountInput);
    await userEvent.type(amountInput, "2");

    expect(screen.queryByTestId("ppu-amount-error")).not.toBeInTheDocument();
    expect(amountInput).not.toHaveAttribute("aria-invalid");
    expect(amountInput).not.toHaveAttribute("aria-describedby");
  });

  it("exposes recipient validation errors with aria-invalid and role='alert'", async () => {
    render(<PayPerUseForm onPay={onPay} loading={false} />);

    const recipientInput = screen.getByRole("textbox", { name: /recipient address/i });
    expect(recipientInput).not.toHaveAttribute("aria-invalid");

    await userEvent.type(recipientInput, "invalid-key");

    await waitFor(() => {
      const recipientError = screen.getByTestId("ppu-recipient-error");
      expect(recipientError).toBeInTheDocument();
      expect(recipientError).toHaveAttribute("role", "alert");
      expect(recipientInput).toHaveAttribute("aria-invalid", "true");
      expect(recipientInput).toHaveAttribute("aria-describedby", "ppu-recipient-error");
    });

    await userEvent.clear(recipientInput);
    await waitFor(() => {
      expect(screen.queryByTestId("ppu-recipient-error")).not.toBeInTheDocument();
      expect(recipientInput).not.toHaveAttribute("aria-invalid");
      expect(recipientInput).not.toHaveAttribute("aria-describedby");
    });
  });

  it("parses large amounts with BigInt precision when checking the daily limit", async () => {
    render(<PayPerUseForm onPay={onPay} loading={false} />);

    const amountInput = screen.getByRole("spinbutton", { name: /amount/i });
    // 9007199254740993.1234567 exceeds Number.MAX_SAFE_INTEGER in stroops
    await userEvent.type(amountInput, "9007199254740993.1234567");

    await waitFor(() => {
      expect(screen.queryByTestId("ppu-amount-error")).not.toBeInTheDocument();
    });
    expect(amountInput).not.toHaveAttribute("aria-invalid");
  });
});

describe("PayPerUseForm retry-safe nonce behaviour (Issue #1628)", () => {
  const VALID_RECIPIENT = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF";
  const onPay = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    onPay.mockResolvedValue(undefined);
    mockBuildPayPerUseWithNonce.mockResolvedValue({ xdr: "built-xdr" });
    mockEnqueueTx.mockResolvedValue({ id: "tx-1", status: "queued" });
  });

  async function fillAndSubmit() {
    const amountInput = screen.getByRole("spinbutton", { name: /amount/i });
    const recipientInput = screen.getByRole("textbox", { name: /recipient address/i });

    await userEvent.type(amountInput, "2");
    await userEvent.type(recipientInput, VALID_RECIPIENT);

    const submitButton = screen.getByRole("button", { name: /pay/i });
    await userEvent.click(submitButton);
  }

  it("generates a nonce and passes it to onPay when submitting a payment", async () => {
    render(<PayPerUseForm onPay={onPay} loading={false} />);

    await fillAndSubmit();

    await waitFor(() => {
      expect(onPay).toHaveBeenCalledTimes(1);
    });

    const callArg = onPay.mock.calls[0][0];
    expect(callArg).toEqual(
      expect.objectContaining({
        nonce: expect.anything(),
      })
    );
    expect(callArg.nonce).toBeTruthy();
  });

  it("reuses the same nonce when the queued transaction is retried after a failure", async () => {
    onPay.mockRejectedValueOnce(new Error("Request timed out"));

    render(<PayPerUseForm onPay={onPay} loading={false} />);

    await fillAndSubmit();

    await waitFor(() => {
      expect(onPay).toHaveBeenCalledTimes(1);
    });

    const firstNonce = onPay.mock.calls[0][0].nonce;

    const retryButton = await screen.findByRole("button", { name: /retry/i });
    await userEvent.click(retryButton);

    await waitFor(() => {
      expect(onPay).toHaveBeenCalledTimes(2);
    });

    const secondNonce = onPay.mock.calls[1][0].nonce;
    expect(secondNonce).toBe(firstNonce);
  });

  it("shows a friendly message when the contract reports the nonce as already used", async () => {
    onPay.mockRejectedValueOnce(new Error("Error(Contract, #12): nonce already used"));

    render(<PayPerUseForm onPay={onPay} loading={false} />);

    await fillAndSubmit();

    const friendlyMessage = await screen.findByText(/already been processed|already used/i);
    expect(friendlyMessage).toBeInTheDocument();
    expect(screen.queryByText(/Error\(Contract, #12\)/i)).not.toBeInTheDocument();
  });
});
