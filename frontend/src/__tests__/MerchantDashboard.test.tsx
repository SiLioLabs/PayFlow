import React from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../stellar");
vi.mock("../hooks/usePolling", () => ({ usePolling: () => {} }));

// MerchantSubscriberTable uses CopyButton — mock it to keep tests simple
vi.mock("../components/CopyButton", () => ({
  default: ({ ariaLabel }: { ariaLabel?: string }) => (
    <button aria-label={ariaLabel ?? "Copy"}>Copy</button>
  ),
}));

vi.mock("../hooks/useTransaction", () => ({
  useTransaction: vi.fn(() => ({
    status: "idle",
    submit: vi.fn(async (fn) => {
      const hash = await fn();
      return hash;
    }),
    error: null,
  })),
}));

vi.mock("../hooks/useWallet", () => ({
  useWallet: vi.fn(() => ({
    signAndSubmit: vi.fn().mockResolvedValue("tx-hash"),
  })),
}));

import * as stellar from "../stellar";
import { useTransaction } from "../hooks/useTransaction";
import MerchantDashboard from "../components/MerchantDashboard";

const NOW = Math.floor(Date.now() / 1000);

// Checksum-valid Stellar public key (StrKey.isValidEd25519PublicKey)
const VALID_ADDR_1 = "GCOEYT3WI3LY34I7DN7BR7AF33TNF2YF4OYTLVPJKMYAWT2RWEF5BUDK";

const SAMPLE_SUBSCRIBER = {
  subscriber: VALID_ADDR_1,
  amount: "10000000",
  interval: 2592000,
  lastCharged: NOW - 2592000,
  nextChargeAt: NOW + 2592000, // future → active
};

interface MockTxState {
  status: "idle" | "pending" | "success" | "failed";
  submit: (fn: () => Promise<string>) => Promise<string>;
  error: string | null;
  hash: string | null;
}

const idleTx = (): MockTxState => ({
  status: "idle",
  submit: vi.fn(async (fn) => fn()),
  error: null,
  hash: null,
});

// MerchantDashboard calls useTransaction() for the batch-charge flow.
function mockUseTransaction(overrides: { batch?: Partial<MockTxState> }) {
  const batchState: MockTxState = { ...idleTx(), ...overrides.batch };
  vi.mocked(useTransaction).mockReturnValue(batchState as any);
  return { batchState };
}

describe("MerchantDashboard", () => {
  beforeEach(() => {
    vi.mocked(stellar.getMerchantRevenue).mockResolvedValue(0n);
    vi.mocked(stellar.getMerchantRevenueDays).mockResolvedValue([]);
    vi.mocked(stellar.getMerchantFeeRecipient).mockResolvedValue(VALID_ADDR_1);
    vi.mocked(stellar.getMerchantMaxPerUse).mockResolvedValue(50000000n); // 5 XLM
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("renders active subscribers with formatted values and copy buttons", async () => {
    vi.mocked(stellar.getMerchantSubscribers).mockResolvedValue([SAMPLE_SUBSCRIBER]);
    vi.mocked(stellar.getMerchantRevenue).mockResolvedValue(100000000n); // 10 XLM
    const onSign = vi.fn().mockResolvedValue("tx-hash");

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    await screen.findByText("GCOEYT…BUDK");

    // Table renders truncated address via formatAddress default (6, 4)
    expect(screen.getByText("GCOEYT…BUDK")).toBeTruthy();
    // Amount column shows XLM value
    expect(screen.getByText("10.0000000 XLM")).toBeTruthy(); // Total Revenue
    expect(screen.getByText("1.0000000 XLM")).toBeTruthy();
    // Status badge shows Active (nextChargeAt is in the future)
    expect(screen.getByText(/active/i)).toBeTruthy();
    // CopyButton rendered for the subscriber address
    expect(screen.getByRole("button", { name: /copy subscriber address/i })).toBeTruthy();
  });

  it("shows an empty state when there are no active subscribers", async () => {
    vi.mocked(stellar.getMerchantSubscribers).mockResolvedValue([]);
    const onSign = vi.fn();

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    await waitFor(() => expect(screen.getByText(/No active subscribers found/i)).toBeTruthy());
  });

  it("renders a virtualized window for large subscriber lists", async () => {
    const manySubscribers = Array.from({ length: 200 }, (_, index) => ({
      ...SAMPLE_SUBSCRIBER,
      subscriber: `GUSER${String(index).padStart(51, "0")}`,
    }));
    vi.mocked(stellar.getMerchantSubscribers).mockResolvedValue(manySubscribers);
    const onSign = vi.fn();

    const { container } = render(
      <MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />
    );

    await waitFor(() => expect(screen.getByText("200 total")).toBeTruthy());

    const renderedRows = container.querySelectorAll(".merchant-subscriber-row");
    expect(renderedRows.length).toBeLessThanOrEqual(20);
  });

  it("enables the batch charge button when subscribers are due", async () => {
    const dueSubscriber = {
      ...SAMPLE_SUBSCRIBER,
      nextChargeAt: Math.floor(Date.now() / 1000) - 10, // 10 seconds ago
    };
    vi.mocked(stellar.getMerchantSubscribers).mockResolvedValue([dueSubscriber]);
    const onSign = vi.fn();

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    await waitFor(() =>
      expect(screen.getByRole("button", { name: /Charge 1 due subscriber/i })).toBeTruthy()
    );
  });

  it("processes a batch charge and shows success message", async () => {
    const dueSubscriber = {
      ...SAMPLE_SUBSCRIBER,
      nextChargeAt: Math.floor(Date.now() / 1000) - 10,
    };
    vi.mocked(stellar.getMerchantSubscribers).mockResolvedValue([dueSubscriber]);
    vi.mocked(stellar.simulateBatchCharge).mockResolvedValue(["Charged"]);
    vi.mocked(stellar.buildBatchChargeTx).mockResolvedValue("batch-xdr");
    const onSign = vi.fn().mockResolvedValue("tx-hash");

    // Mock useTransaction to return success after submit
    const mockSubmit = vi.fn(async (fn) => {
      await fn();
      return "tx-hash";
    });
    vi.mocked(useTransaction).mockReturnValue({
      status: "success",
      submit: mockSubmit,
      error: null,
      hash: "tx-hash",
    });

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    await waitFor(() => screen.getByRole("button", { name: /Charge 1 due subscriber/i }));
    const button = screen.getByRole("button", { name: /Charge 1 due subscriber/i });

    await userEvent.click(button);

    await waitFor(() =>
      expect(screen.getByText(/Batch charge submitted successfully!/i)).toBeTruthy()
    );
    expect(screen.getByText("Charged")).toBeTruthy();
    expect(stellar.simulateBatchCharge).toHaveBeenCalled();
    expect(stellar.buildBatchChargeTx).toHaveBeenCalled();
  });

  // ── Revenue Display (Non-custodial) ──────────────────────────────────

  it("displays total earned revenue and non-custodial settlement note", async () => {
    vi.mocked(stellar.getMerchantSubscribers).mockResolvedValue([]);
    vi.mocked(stellar.getMerchantRevenue).mockResolvedValue(50000000n); // 5 XLM
    mockUseTransaction({});

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={vi.fn()} refreshTrigger={0} />);

    const revenueElement = await screen.findByTestId("merchant-total-revenue");
    expect(revenueElement.textContent).toContain("5.0000000 XLM");
    expect(screen.getByTestId("merchant-revenue-settlement-note")).toHaveTextContent(
      /analytics total, not a withdrawable balance/i
    );
    expect(screen.getByTestId("merchant-revenue-settlement-note")).toHaveTextContent(
      /legacy contract withdrawal method.*not safe to use/i
    );
    expect(screen.queryByRole("button", { name: /withdraw revenue/i })).not.toBeInTheDocument();
    expect(
      screen.getByText(/Non-custodial: Revenue is transferred directly to your wallet/i)
    ).toBeTruthy();
  });

  it("uses daily revenue buckets for the seven-day sparkline", async () => {
    vi.mocked(stellar.getMerchantRevenueDays).mockResolvedValue([
      { day: 20_000, amount: 12_500_000n },
    ]);

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={vi.fn()} refreshTrigger={0} />);

    expect(await screen.findAllByText("1.2500000 XLM")).not.toHaveLength(0);
    expect(stellar.getMerchantRevenueDays).toHaveBeenCalledWith("GMERCHANT");
  });

  // ── Settings (fee recipient & max per use) ──────────────────────────

  it("displays the current fee recipient and max-per-use values", async () => {
    vi.mocked(stellar.getMerchantFeeRecipient).mockResolvedValue(VALID_ADDR_1);
    vi.mocked(stellar.getMerchantMaxPerUse).mockResolvedValue(50000000n); // 5 XLM
    mockUseTransaction({});

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={vi.fn()} refreshTrigger={0} />);

    await waitFor(() => expect(stellar.getMerchantFeeRecipient).toHaveBeenCalledWith("GMERCHANT"));
    expect(stellar.getMerchantMaxPerUse).toHaveBeenCalledWith("GMERCHANT");

    // Current fee recipient is displayed (full or truncated)
    expect(await screen.findByText(/GCOEYT/)).toBeTruthy();
    // Current max per use is displayed in XLM
    expect(await screen.findByText(/5\.0000000 XLM/)).toBeTruthy();
  });

  it("validates the fee recipient address and disables submit when invalid", async () => {
    mockUseTransaction({});
    const onSign = vi.fn().mockResolvedValue("tx-hash");

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    const input = await screen.findByLabelText(/fee recipient/i);
    await userEvent.clear(input);
    await userEvent.type(input, "NOT_A_VALID_ADDRESS");

    expect(await screen.findByText(/invalid.*address/i)).toBeTruthy();
    const submit = screen.getByRole("button", { name: /save fee recipient|update fee recipient/i });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(stellar.buildSetMerchantFeeRecipientTx).not.toHaveBeenCalled();
  });

  it("validates the max-per-use amount and disables submit when non-positive or invalid", async () => {
    mockUseTransaction({});
    const onSign = vi.fn().mockResolvedValue("tx-hash");

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    const input = await screen.findByLabelText(/max.*per.*use/i);
    await userEvent.clear(input);
    await userEvent.type(input, "0");

    expect(await screen.findByText(/must be greater than zero|invalid/i)).toBeTruthy();
    const submit = screen.getByRole("button", { name: /save max|update max/i });
    expect((submit as HTMLButtonElement).disabled).toBe(true);
    expect(stellar.buildSetMerchantMaxPerUseTx).not.toHaveBeenCalled();
  });

  it("submits a valid fee recipient change through the transaction flow", async () => {
    const NEW_ADDR = "GCOEYT3WI3LY34I7DN7BR7AF33TNF2YF4OYTLVPJKMYAWT2RWEF5BUDK";
    vi.mocked(stellar.buildSetMerchantFeeRecipientTx).mockResolvedValue("fee-xdr");
    const onSign = vi.fn().mockResolvedValue("tx-hash");
    const mockSubmit = vi.fn(async (fn) => {
      await fn();
      return "tx-hash";
    });
    vi.mocked(useTransaction).mockReturnValue({
      status: "success",
      submit: mockSubmit,
      error: null,
      hash: "tx-hash",
    });

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    const input = await screen.findByLabelText(/fee recipient/i);
    await userEvent.clear(input);
    await userEvent.type(input, NEW_ADDR);

    const submit = screen.getByRole("button", { name: /save fee recipient|update fee recipient/i });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(submit);

    await waitFor(() =>
      expect(stellar.buildSetMerchantFeeRecipientTx).toHaveBeenCalledWith("GMERCHANT", NEW_ADDR)
    );
    expect(onSign).toHaveBeenCalledWith("fee-xdr");
    expect(await screen.findByText(/fee recipient.*updated|success/i)).toBeTruthy();
  });

  it("submits a valid max-per-use change through the transaction flow", async () => {
    vi.mocked(stellar.buildSetMerchantMaxPerUseTx).mockResolvedValue("max-xdr");
    const onSign = vi.fn().mockResolvedValue("tx-hash");
    const mockSubmit = vi.fn(async (fn) => {
      await fn();
      return "tx-hash";
    });
    vi.mocked(useTransaction).mockReturnValue({
      status: "success",
      submit: mockSubmit,
      error: null,
      hash: "tx-hash",
    });

    render(<MerchantDashboard merchantKey="GMERCHANT" onSign={onSign} refreshTrigger={0} />);

    const input = await screen.findByLabelText(/max.*per.*use/i);
    await userEvent.clear(input);
    await userEvent.type(input, "10");

    const submit = screen.getByRole("button", { name: /save max|update max/i });
    expect((submit as HTMLButtonElement).disabled).toBe(false);
    await userEvent.click(submit);

    await waitFor(() =>
      expect(stellar.buildSetMerchantMaxPerUseTx).toHaveBeenCalledWith("GMERCHANT", 100000000n)
    );
    expect(onSign).toHaveBeenCalledWith("max-xdr");
    expect(await screen.findByText(/max.*per.*use.*updated|success/i)).toBeTruthy();
  });
});
