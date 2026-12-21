import React from "react";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, act } from "@testing-library/react";

import SubscribeForm from "../components/SubscribeForm";
import {
  useFormValidation,
  validateStroopAmount,
  validateInterval,
  validateAddress,
} from "../hooks/useFormValidation";
import { CONTRACT_LIMITS } from "../constants";

// ---------------------------------------------------------------------------
// Mock stellar module — must include all exports used transitively
// ---------------------------------------------------------------------------
vi.mock("../stellar", () => ({
  getAllowance: vi.fn(() => Promise.resolve(0n)),
  getProtocolFee: vi.fn(() =>
    Promise.resolve({ collector: "GCOLLECTOR", bps: 0 })
  ),
  calculateProtocolFee: vi.fn((gross: bigint, bps: number) => (gross * BigInt(bps)) / 10_000n),
  fetchEvents: vi.fn(() => Promise.resolve({ events: [], nextCursor: undefined })),
  buildSubscribeTx: vi.fn().mockResolvedValue("mock-xdr"),
  buildSubscribeWithEndConditionsTx: vi.fn().mockResolvedValue("mock-fixed-xdr"),
  buildSubscribeAdditionalTx: vi.fn().mockResolvedValue("mock-additional-xdr"),
  DEFAULT_TOKEN: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
  RPC_URL: "https://soroban-testnet.stellar.org",
  NETWORK_PASSPHRASE: "Test SDF Network ; September 2015",
  CONTRACT_ID: "CTEST",
  TOKEN_CONTRACT_ID: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
  server: {
    getAccount: vi.fn().mockResolvedValue({}),
    getTransaction: vi.fn().mockResolvedValue({ status: "SUCCESS", returnValue: null }),
    sendTransaction: vi.fn().mockResolvedValue({ hash: "mock-hash", errorResult: undefined }),
  },
  getServer: vi.fn(() => ({ getAccount: vi.fn().mockResolvedValue({}) })),
}));

// Grab mocked stellar module at module scope (hoisted mock is synchronous)
import * as stellarMock from "../stellar";
const mockServer = stellarMock.server as unknown as {
  getAccount: ReturnType<typeof vi.fn>;
  getTransaction: ReturnType<typeof vi.fn>;
  sendTransaction: ReturnType<typeof vi.fn>;
};
const mockBuildSubscribeTx = stellarMock.buildSubscribeTx as ReturnType<typeof vi.fn>;
const mockBuildSubscribeWithEndConditionsTx =
  stellarMock.buildSubscribeWithEndConditionsTx as ReturnType<typeof vi.fn>;
const mockBuildSubscribeAdditionalTx =
  stellarMock.buildSubscribeAdditionalTx as ReturnType<typeof vi.fn>;
const mockGetAllowance = stellarMock.getAllowance as ReturnType<typeof vi.fn>;
const mockGetProtocolFee = stellarMock.getProtocolFee as ReturnType<typeof vi.fn>;

async function confirmSummary() {
  await userEvent.click(await screen.findByTestId("subscribe-confirm"));
}

// Mock child components that require external context / RPC calls
vi.mock("../components/BalanceDisplay", () => ({
  default: () => <div data-testid="balance-display" />,
}));

vi.mock("../components/AllowanceDisplay", () => ({
  default: () => <div data-testid="allowance-display" />,
}));

vi.mock("../components/IntervalSelector", () => ({
  default: ({ value, onChange }: { value: number; onChange: (v: number) => void }) => (
    <select
      data-testid="interval-select"
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
    >
      <option value={86400}>Daily</option>
      <option value={604800}>Weekly</option>
      <option value={2592000}>Monthly</option>
      {/* sub-minimum value for testing validation */}
      <option value={3600}>Hourly (invalid)</option>
    </select>
  ),
}));

vi.mock("../components/AddressBook", () => ({
  default: ({ onClose }: { onClose: () => void }) => (
    <div data-testid="address-book">
      <button onClick={onClose}>Close</button>
    </div>
  ),
}));

vi.mock("../components/Toast", () => ({
  default: () => <div data-testid="toast-container" />,
}));

vi.mock("../components/ReferralPanel", () => ({
  default: ({ publicKey }: { publicKey: string | null }) => (
    <div data-testid="referral-panel">
      Referral: {publicKey || "not connected"}
    </div>
  ),
}));

// ---------------------------------------------------------------------------
// Valid Stellar addresses for tests (generated via Keypair.random())
// ---------------------------------------------------------------------------
const VALID_MERCHANT = "GARWT7ZMBP23JGTISGFVDSX55SC3LMAAD5PSFBYTS3EDTMDNY4XHW3SZ";
const VALID_USER = "GB5RRJJAWEZVPYO2RW5FGYP5M2YGI3T4Q53CAA3FPIJJG4ZOFMJYGMDM";
const VALID_REFERRER = "GDBD3A73O4IRLQMJTPFBPRHTR5T4S6B4XPCPAEKY4LHWE7U7NSBH3ODR";

// ---------------------------------------------------------------------------
// Constants verification
// ---------------------------------------------------------------------------

describe("CONTRACT_LIMITS constants", () => {
  it("MIN_INTERVAL_SECONDS is 86400 (1 day)", () => {
    expect(CONTRACT_LIMITS.MIN_INTERVAL_SECONDS).toBe(86400);
  });

  it("MAX_SUBSCRIPTION_AMOUNT is 100 trillion stroops", () => {
    expect(CONTRACT_LIMITS.MAX_SUBSCRIPTION_AMOUNT).toBe(100_000_000_000_000n);
  });
});

// ---------------------------------------------------------------------------
// Pure validation function unit tests
// ---------------------------------------------------------------------------

describe("validateStroopAmount", () => {
  const max = CONTRACT_LIMITS.MAX_SUBSCRIPTION_AMOUNT;

  it("rejects empty string", () => {
    const result = validateStroopAmount("", max);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/greater than 0/i);
  });

  it("rejects zero", () => {
    const result = validateStroopAmount("0", max);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/greater than 0/i);
  });

  it("rejects negative value", () => {
    const result = validateStroopAmount("-1", max);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/greater than 0/i);
  });

  it("rejects non-numeric string", () => {
    const result = validateStroopAmount("abc", max);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/greater than 0/i);
  });

  it("accepts a small positive amount (1 stroop = 0.0000001 XLM)", () => {
    const result = validateStroopAmount("0.0000001", max);
    expect(result.valid).toBe(true);
  });

  it("accepts amount exactly at max (10_000_000 XLM = 100_000_000_000_000 stroops)", () => {
    const result = validateStroopAmount("10000000", max);
    expect(result.valid).toBe(true);
  });

  it("rejects amount exceeding MAX_SUBSCRIPTION_AMOUNT (10_000_001 XLM)", () => {
    // 10_000_001 XLM → 100_000_010_000_000 stroops > 100_000_000_000_000n
    const result = validateStroopAmount("10000001", max);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/exceeds maximum/i);
  });

  it("accepts a typical subscription amount (5 XLM)", () => {
    const result = validateStroopAmount("5", max);
    expect(result.valid).toBe(true);
  });
});

describe("validateInterval", () => {
  const min = CONTRACT_LIMITS.MIN_INTERVAL_SECONDS; // 86400

  it("rejects zero", () => {
    const result = validateInterval(0, min);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/greater than 0/i);
  });

  it("rejects negative value", () => {
    const result = validateInterval(-1, min);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/greater than 0/i);
  });

  it("rejects interval below minimum (3600 < 86400)", () => {
    const result = validateInterval(3600, min);
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/at least 86400/i);
  });

  it("rejects interval of 86399 (one second short of minimum)", () => {
    const result = validateInterval(86399, min);
    expect(result.valid).toBe(false);
  });

  it("accepts interval exactly at minimum (86400)", () => {
    const result = validateInterval(86400, min);
    expect(result.valid).toBe(true);
  });

  it("accepts weekly interval (604800)", () => {
    const result = validateInterval(604800, min);
    expect(result.valid).toBe(true);
  });

  it("accepts monthly interval (2592000)", () => {
    const result = validateInterval(2592000, min);
    expect(result.valid).toBe(true);
  });
});

describe("validateAddress", () => {
  it("rejects empty string", () => {
    const result = validateAddress("");
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/required/i);
  });

  it("rejects address shorter than 56 chars", () => {
    const result = validateAddress("GABCDE");
    expect(result.valid).toBe(false);
    expect(result.error).toMatch(/invalid stellar address/i);
  });

  it("rejects a string that does not have a valid Stellar checksum", () => {
    // 56 chars but invalid checksum
    const result = validateAddress("G" + "A".repeat(55));
    expect(result.valid).toBe(false);
  });

  it("accepts VALID_MERCHANT — a real valid Stellar Ed25519 public key", () => {
    const result = validateAddress(VALID_MERCHANT);
    expect(result.valid).toBe(true);
  });

  it("accepts VALID_USER — another real valid Stellar Ed25519 public key", () => {
    const result = validateAddress(VALID_USER);
    expect(result.valid).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// useFormValidation hook tests
// ---------------------------------------------------------------------------

describe("useFormValidation hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockServer.getAccount.mockResolvedValue({});
    mockServer.getTransaction.mockResolvedValue({ status: "SUCCESS", returnValue: null });
    mockServer.sendTransaction.mockResolvedValue({ hash: "mock-hash", errorResult: undefined });
  });

  it("starts with no errors and isValid true", () => {
    const { result } = renderHook(() => useFormValidation());
    expect(result.current.errors).toEqual({});
    expect(result.current.isValid).toBe(true);
  });

  it("validate() returns false and sets errors for invalid merchant", () => {
    const { result } = renderHook(() => useFormValidation());
    let valid: boolean;
    act(() => {
      valid = result.current.validate({
        merchant: "INVALID",
        amount: "5",
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(valid!).toBe(false);
    expect(result.current.errors.merchant).toBeTruthy();
    expect(result.current.isValid).toBe(false);
  });

  it("validate() returns false and sets errors for zero amount", () => {
    const { result } = renderHook(() => useFormValidation());
    let valid: boolean;
    act(() => {
      valid = result.current.validate({
        merchant: VALID_MERCHANT,
        amount: "0",
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(valid!).toBe(false);
    expect(result.current.errors.amount).toBeTruthy();
  });

  it("validate() returns false and sets errors for amount exceeding max", () => {
    const { result } = renderHook(() => useFormValidation());
    let valid: boolean;
    act(() => {
      valid = result.current.validate({
        merchant: VALID_MERCHANT,
        amount: "10000001", // > 10_000_000 XLM = 100_000_010_000_000 stroops > max
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(valid!).toBe(false);
    expect(result.current.errors.amount).toMatch(/exceeds maximum/i);
  });

  it("validate() returns false and sets errors for interval below min (3600 < 86400)", () => {
    const { result } = renderHook(() => useFormValidation());
    let valid: boolean;
    act(() => {
      valid = result.current.validate({
        merchant: VALID_MERCHANT,
        amount: "5",
        interval: 3600, // below MIN_INTERVAL_SECONDS=86400
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(valid!).toBe(false);
    expect(result.current.errors.interval).toBeTruthy();
  });

  it("validate() returns true and clears errors when all fields are valid", () => {
    const { result } = renderHook(() => useFormValidation());
    // First make it invalid
    act(() => {
      result.current.validate({
        merchant: "INVALID",
        amount: "0",
        interval: 100,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(result.current.isValid).toBe(false);

    // Then fix all fields
    act(() => {
      result.current.validate({
        merchant: VALID_MERCHANT,
        amount: "5",
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(result.current.isValid).toBe(true);
    expect(result.current.errors).toEqual({});
  });

  it("validateAsync() calls server.getAccount for a valid merchant", async () => {
    mockServer.getAccount.mockResolvedValue({});
    const { result } = renderHook(() => useFormValidation());
    let valid: boolean;
    await act(async () => {
      valid = await result.current.validateAsync({
        merchant: VALID_MERCHANT,
        amount: "5",
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(valid!).toBe(true);
    expect(mockServer.getAccount).toHaveBeenCalledWith(VALID_MERCHANT);
  });

  it("validateAsync() returns false without calling getAccount for invalid merchant", async () => {
    const { result } = renderHook(() => useFormValidation());
    let valid: boolean;
    await act(async () => {
      valid = await result.current.validateAsync({
        merchant: "INVALID",
        amount: "5",
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(valid!).toBe(false);
    expect(mockServer.getAccount).not.toHaveBeenCalled();
  });

  it("validateAsync() sets 'Account not found' error when getAccount throws", async () => {
    mockServer.getAccount.mockRejectedValueOnce(new Error("Not found"));
    const { result } = renderHook(() => useFormValidation());
    await act(async () => {
      await result.current.validateAsync({
        merchant: VALID_MERCHANT,
        amount: "5",
        interval: 86400,
        tokenAddress: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
      });
    });
    expect(result.current.errors.merchant).toMatch(/not found/i);
  });
});

// ---------------------------------------------------------------------------
// SubscribeForm component integration tests
// ---------------------------------------------------------------------------

function renderForm(props?: Partial<React.ComponentProps<typeof SubscribeForm>>) {
  const onSign = vi.fn().mockResolvedValue("mock-hash");
  const onSuccess = vi.fn();
  const announce = vi.fn();
  render(
    <SubscribeForm
      userKey={VALID_USER}
      onSign={onSign}
      onSuccess={onSuccess}
      announce={announce}
      {...props}
    />
  );
  return { onSign, onSuccess, announce };
}

describe("SubscribeForm component — inline validation on blur", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockServer.getAccount.mockResolvedValue({});
    mockServer.getTransaction.mockResolvedValue({ status: "SUCCESS", returnValue: null });
    mockServer.sendTransaction.mockResolvedValue({ hash: "mock-hash", errorResult: undefined });
    mockBuildSubscribeTx.mockResolvedValue("mock-xdr");
  });

  it("does not show merchant error before field is touched", () => {
    renderForm();
    expect(screen.queryByTestId("merchant-error")).not.toBeInTheDocument();
  });

  it("shows merchant error after blur with empty value", async () => {
    renderForm();
    const input = screen.getByTestId("merchant-input");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByTestId("merchant-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("merchant-error")).toHaveAttribute("role", "alert");
  });

  it("shows merchant error after blur with invalid address", async () => {
    renderForm();
    const input = screen.getByTestId("merchant-input");
    await userEvent.type(input, "INVALID_ADDRESS");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByTestId("merchant-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("merchant-error")).toHaveTextContent(/invalid stellar address/i);
  });

  it("merchant input has aria-invalid=true after blur with invalid address", async () => {
    renderForm();
    const input = screen.getByTestId("merchant-input");
    await userEvent.type(input, "BADADDR");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
    });
  });

  it("merchant input has aria-describedby pointing to error element", async () => {
    renderForm();
    const input = screen.getByTestId("merchant-input");
    await userEvent.type(input, "BADADDR");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-describedby", "merchant-error");
    });
  });

  it("clears merchant error after entering a valid address", async () => {
    renderForm();
    const input = screen.getByTestId("merchant-input");
    // First trigger an error
    await userEvent.type(input, "BADADDR");
    fireEvent.blur(input);
    await waitFor(() => expect(screen.getByTestId("merchant-error")).toBeInTheDocument());

    // Clear and type a valid address — validate() runs on change via useEffect
    await userEvent.clear(input);
    await userEvent.type(input, VALID_MERCHANT);
    await waitFor(() => {
      expect(screen.queryByTestId("merchant-error")).not.toBeInTheDocument();
    });
  });

  it("does not show amount error before field is touched", () => {
    renderForm();
    expect(screen.queryByTestId("amount-error")).not.toBeInTheDocument();
  });

  it("shows amount error after blur with empty value", async () => {
    renderForm();
    const input = screen.getByTestId("amount-input");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByTestId("amount-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("amount-error")).toHaveAttribute("role", "alert");
  });

  it("shows amount error for zero value after blur", async () => {
    renderForm();
    const input = screen.getByTestId("amount-input");
    await userEvent.type(input, "0");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByTestId("amount-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("amount-error")).toHaveTextContent(/greater than 0/i);
  });

  it("shows amount error for value exceeding MAX_SUBSCRIPTION_AMOUNT (10_000_001 XLM)", async () => {
    renderForm();
    const input = screen.getByTestId("amount-input");
    // 10_000_001 XLM → 100_000_010_000_000 stroops > max of 100_000_000_000_000n
    await userEvent.type(input, "10000001");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(screen.getByTestId("amount-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("amount-error")).toHaveTextContent(/exceeds maximum/i);
  });

  it("amount input has aria-invalid=true after blur with invalid value", async () => {
    renderForm();
    const input = screen.getByTestId("amount-input");
    await userEvent.type(input, "-5");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-invalid", "true");
    });
  });

  it("amount input has aria-describedby pointing to error element", async () => {
    renderForm();
    const input = screen.getByTestId("amount-input");
    await userEvent.type(input, "0");
    fireEvent.blur(input);
    await waitFor(() => {
      expect(input).toHaveAttribute("aria-describedby", "amount-error");
    });
  });

  it("shows interval error after blur with sub-minimum value (3600 < 86400)", async () => {
    renderForm();
    const select = screen.getByTestId("interval-select");
    // Select the sub-minimum option
    await userEvent.selectOptions(select, "3600");
    const wrapper = screen.getByTestId("interval-wrapper");
    fireEvent.blur(wrapper);
    await waitFor(() => {
      expect(screen.getByTestId("interval-error")).toBeInTheDocument();
    });
    expect(screen.getByTestId("interval-error")).toHaveAttribute("role", "alert");
    expect(screen.getByTestId("interval-error")).toHaveTextContent(/at least 86400/i);
  });

  it("submit button is disabled when form is invalid (empty fields on mount)", () => {
    renderForm();
    const btn = screen.getByRole("button", { name: /subscribe/i });
    expect(btn).toBeDisabled();
  });

  it("submit button becomes enabled when all fields are valid", async () => {
    renderForm();
    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");

    // Default interval is Monthly (2592000) which passes validation
    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "5");

    await waitFor(
      () => {
        expect(screen.getByRole("button", { name: /subscribe/i })).not.toBeDisabled();
      },
      { timeout: 3000 }
    );
  });

  it("submit marks all fields as touched — merchant error shown when merchant is empty", async () => {
    renderForm();
    const amountInput = screen.getByTestId("amount-input");
    await userEvent.type(amountInput, "5");

    // Form is disabled because merchant is empty — submit via form.submit to bypass disabled check
    const form = document.querySelector("form")!;
    fireEvent.submit(form);

    // After submit attempt all fields are touched — merchant error must appear
    await waitFor(() => {
      expect(screen.getByTestId("merchant-error")).toBeInTheDocument();
    });
  });

  it("submit is blocked when amount is 0 — amount error shown after submit attempt", async () => {
    renderForm();
    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");

    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "0");

    const form = document.querySelector("form")!;
    fireEvent.submit(form);

    await waitFor(() => {
      expect(screen.getByTestId("amount-error")).toBeInTheDocument();
    });
  });

  it("calls buildSubscribeTx and onSign when valid form is submitted", async () => {
    mockBuildSubscribeTx.mockResolvedValue("mock-xdr");
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    const onSuccess = vi.fn();

    render(
      <SubscribeForm
        userKey={VALID_USER}
        onSign={onSign}
        onSuccess={onSuccess}
        announce={vi.fn()}
      />
    );

    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");

    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "5");

    await waitFor(
      () => {
        expect(screen.getByRole("button", { name: /subscribe/i })).not.toBeDisabled();
      },
      { timeout: 3000 }
    );

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));
    await confirmSummary();

    await waitFor(() => {
      expect(mockBuildSubscribeTx).toHaveBeenCalled();
      expect(onSign).toHaveBeenCalledWith("mock-xdr");
    });
  });

  it("builds a fixed-term subscription with both end conditions", async () => {
      mockBuildSubscribeWithEndConditionsTx.mockResolvedValue("mock-fixed-xdr");
      const onSign = vi.fn().mockResolvedValue("mock-hash");
      render(
        <SubscribeForm
          userKey={VALID_USER}
          onSign={onSign}
          onSuccess={vi.fn()}
          announce={vi.fn()}
        />
      );

      await userEvent.type(screen.getByTestId("merchant-input"), VALID_MERCHANT);
      await userEvent.type(screen.getByTestId("amount-input"), "5");
      await userEvent.click(screen.getByRole("checkbox", { name: /fixed-term/i }));
      await userEvent.type(screen.getByTestId("max-cycles-input"), "12");
      const endAt = new Date(Date.now() + 86_400_000).toISOString().slice(0, 16);
      fireEvent.change(screen.getByTestId("end-at-input"), { target: { value: endAt } });

      await waitFor(() =>
        expect(screen.getByRole("button", { name: /subscribe/i })).toBeEnabled()
      );
      await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));
      await confirmSummary();

      await waitFor(() =>
        expect(mockBuildSubscribeWithEndConditionsTx).toHaveBeenCalledWith(
          VALID_USER,
          VALID_MERCHANT,
          50_000_000n,
          2_592_000n,
          "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
          0n,
          null,
          12,
          expect.any(BigInt)
        )
      );
      expect(onSign).toHaveBeenCalledWith("mock-fixed-xdr");
  });

    it("shows an error when fixed-term mode has neither end condition", async () => {
      render(
        <SubscribeForm
          userKey={VALID_USER}
          onSign={vi.fn()}
          onSuccess={vi.fn()}
          announce={vi.fn()}
        />
      );

      await userEvent.type(screen.getByTestId("merchant-input"), VALID_MERCHANT);
      await userEvent.type(screen.getByTestId("amount-input"), "5");
      await userEvent.click(screen.getByRole("checkbox", { name: /fixed-term/i }));

      expect(screen.getByTestId("fixed-term-error")).toHaveTextContent(
        /choose at least one/i
      );
    });

    it("builds subscribe_additional for an additional subscription", async () => {
      mockBuildSubscribeAdditionalTx.mockResolvedValue("mock-additional-xdr");
      const onSign = vi.fn().mockResolvedValue("mock-hash");
      render(
        <SubscribeForm
          userKey={VALID_USER}
          onSign={onSign}
          onSuccess={vi.fn()}
          announce={vi.fn()}
          additional
        />
      );

      await userEvent.type(screen.getByTestId("merchant-input"), VALID_MERCHANT);
      await userEvent.type(screen.getByTestId("amount-input"), "5");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: /create additional subscription/i })).toBeEnabled()
      );
      await userEvent.click(
        screen.getByRole("button", { name: /create additional subscription/i })
      );
      await confirmSummary();

      await waitFor(() =>
        expect(mockBuildSubscribeAdditionalTx).toHaveBeenCalledWith(
          VALID_USER,
          VALID_MERCHANT,
          50_000_000n,
          2_592_000n,
          "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAABSC4",
          0n
        )
      );
      expect(onSign).toHaveBeenCalledWith("mock-additional-xdr");
    });
  });

describe("SubscribeForm component — async validation gating", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildSubscribeTx.mockResolvedValue("mock-xdr");
  });

  function deferredAccount() {
    let resolve!: (v: unknown) => void;
    let reject!: (e: unknown) => void;
    mockServer.getAccount.mockReturnValueOnce(
      new Promise((res, rej) => {
        resolve = res;
        reject = rej;
      })
    );
    return { resolve: () => resolve({}), reject: () => reject(new Error("Not found")) };
  }

  async function fillValidForm() {
    await userEvent.type(screen.getByTestId("merchant-input"), VALID_MERCHANT);
    await userEvent.type(screen.getByTestId("amount-input"), "5");
    await waitFor(() => expect(screen.getByRole("button", { name: /subscribe/i })).toBeEnabled());
  }

  it("disables submit while the account check is in flight, then submits once it resolves", async () => {
    const account = deferredAccount();
    const { onSign } = renderForm();
    await fillValidForm();

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));

    const button = await screen.findByRole("button", { name: /validating/i });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("aria-busy", "true");
    expect(mockServer.getAccount).toHaveBeenCalledWith(VALID_MERCHANT);
    expect(mockBuildSubscribeTx).not.toHaveBeenCalled();

    // A second submit mid-flight is ignored rather than racing the check.
    fireEvent.submit(document.querySelector("form")!);
    expect(mockServer.getAccount).toHaveBeenCalledTimes(1);

    await act(async () => {
      account.resolve();
    });

    await confirmSummary();
    await waitFor(() => expect(onSign).toHaveBeenCalledWith("mock-xdr"));
    expect(mockBuildSubscribeTx).toHaveBeenCalledTimes(1);
  });

  it("does not submit and shows an error when the merchant account is missing", async () => {
    const account = deferredAccount();
    const { onSign } = renderForm();
    await fillValidForm();

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));
    await act(async () => {
      account.reject();
    });

    expect(await screen.findByTestId("merchant-error")).toHaveTextContent(
      "Account not found on network."
    );
    expect(mockBuildSubscribeTx).not.toHaveBeenCalled();
    expect(onSign).not.toHaveBeenCalled();
  });

  it("aborts the stale check when a field changes mid-flight and does not submit", async () => {
    const account = deferredAccount();
    const { onSign } = renderForm();
    await fillValidForm();

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));
    await screen.findByRole("button", { name: /validating/i });

    fireEvent.change(screen.getByTestId("merchant-input"), {
      target: { value: VALID_REFERRER },
    });

    await waitFor(() => expect(screen.getByRole("button", { name: /subscribe/i })).toBeEnabled());

    await act(async () => {
      account.resolve();
    });

    expect(mockBuildSubscribeTx).not.toHaveBeenCalled();
    expect(onSign).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Referral validation tests
// ---------------------------------------------------------------------------

describe("Referral field validation", () => {
  it("allows empty referrer (optional field)", async () => {
    renderForm();
    // Form should be submittable with all required fields filled but no referrer
    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");

    fireEvent.change(merchantInput, { target: { value: VALID_MERCHANT } });
    fireEvent.change(amountInput, { target: { value: "5" } });

    const submitBtn = screen.getByRole("button", { name: /subscribe/i });
    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });
  });

  it("allows valid referrer address", async () => {
    renderForm();
    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");
    const referrerInput = screen.getByTestId("referrer-input");

    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "5");
    await userEvent.type(referrerInput, VALID_REFERRER);
    fireEvent.blur(referrerInput);

    const submitBtn = screen.getByRole("button", { name: /subscribe/i });
    await waitFor(() => {
      expect(submitBtn).not.toBeDisabled();
    });

    // No error message should appear for valid referrer
    expect(screen.queryByTestId("referrer-error")).not.toBeInTheDocument();
  });

  it("blocks self-referral with error message", async () => {
    renderForm({ userKey: VALID_USER });
    const referrerInput = screen.getByTestId("referrer-input");

    await userEvent.type(referrerInput, VALID_USER);
    fireEvent.blur(referrerInput);

    await waitFor(() => {
      const errorMsg = screen.getByTestId("referrer-error");
      expect(errorMsg).toBeInTheDocument();
      expect(errorMsg).toHaveTextContent(/cannot refer yourself/i);
    });

    const submitBtn = screen.getByRole("button", { name: /subscribe/i });
    expect(submitBtn).toBeDisabled();
  });

  it("shows error for invalid referrer address format", async () => {
    renderForm();
    const referrerInput = screen.getByTestId("referrer-input");

    await userEvent.type(referrerInput, "INVALID_ADDRESS");
    fireEvent.blur(referrerInput);

    await waitFor(() => {
      const errorMsg = screen.getByTestId("referrer-error");
      expect(errorMsg).toBeInTheDocument();
      expect(errorMsg).toHaveTextContent(/invalid stellar address format/i);
    });
  });

  it("clears referrer error when user corrects the address", async () => {
    renderForm();
    const referrerInput = screen.getByTestId("referrer-input");

    // Type invalid address
    await userEvent.type(referrerInput, "INVALID");
    fireEvent.blur(referrerInput);

    await waitFor(() => {
      expect(screen.getByTestId("referrer-error")).toBeInTheDocument();
    });

    // Clear and type valid address
    await userEvent.clear(referrerInput);
    await userEvent.type(referrerInput, VALID_REFERRER);
    fireEvent.blur(referrerInput);

    // Error should be gone
    await waitFor(() => {
      expect(screen.queryByTestId("referrer-error")).not.toBeInTheDocument();
    });
  });

  it("passes valid referrer to buildSubscribeTx on submit", async () => {
    mockBuildSubscribeTx.mockResolvedValue("mock-xdr");
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    const onSuccess = vi.fn();

    render(<SubscribeForm userKey={VALID_USER} onSign={onSign} onSuccess={onSuccess} />);

    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");
    const referrerInput = screen.getByTestId("referrer-input");

    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "5");
    await userEvent.type(referrerInput, VALID_REFERRER);

    // Wait for debounce on amount input to propagate to parent state
    await waitFor(() => {
      expect(screen.getByRole("button", { name: /subscribe/i })).not.toBeDisabled();
    });

    // Extra wait to ensure amountStroops state is fully settled
    await new Promise((r) => setTimeout(r, 400));

    const submitBtn = screen.getByRole("button", { name: /subscribe/i });
    await userEvent.click(submitBtn);
    await confirmSummary();

    await waitFor(() => {
      expect(mockBuildSubscribeTx).toHaveBeenCalled();
      const call = mockBuildSubscribeTx.mock.calls[0];
      // buildSubscribeTx(userKey, merchant, stroops, interval, token, referrer, metadata)
      expect(call[5]).toBe(VALID_REFERRER); // referrer should be passed
    });
  });

  it("passes null referrer to buildSubscribeTx when referrer field is empty", async () => {
    mockBuildSubscribeTx.mockClear();
    mockBuildSubscribeTx.mockResolvedValue("mock-xdr");
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    const onSuccess = vi.fn();

    render(<SubscribeForm userKey={VALID_USER} onSign={onSign} onSuccess={onSuccess} />);

    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");

    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "5");
    // Don't type anything in referrerInput

    const submitBtn = screen.getByRole("button", { name: /subscribe/i });
    await userEvent.click(submitBtn);
    await confirmSummary();

    await waitFor(() => {
      expect(mockBuildSubscribeTx).toHaveBeenCalled();
      const call = mockBuildSubscribeTx.mock.calls[0];
      // referrer should be null when empty
      expect(call[5]).toBe(null);
    });
  });

  it("trims whitespace from referrer before validation", async () => {
    renderForm();
    const merchantInput = screen.getByTestId("merchant-input");
    const amountInput = screen.getByTestId("amount-input");
    const referrerInput = screen.getByTestId("referrer-input");

    await userEvent.type(merchantInput, VALID_MERCHANT);
    await userEvent.type(amountInput, "5");
    await userEvent.type(referrerInput, `  ${VALID_REFERRER}  `);
    fireEvent.blur(referrerInput);

    // Wait for debounce and verify no referrer error and button enabled
    await waitFor(() => {
      expect(screen.queryByTestId("referrer-error")).not.toBeInTheDocument();
      expect(screen.getByRole("button", { name: /subscribe/i })).not.toBeDisabled();
    });
  });
});

// ---------------------------------------------------------------------------
// ReferralPanel integration tests
// ---------------------------------------------------------------------------

describe("ReferralPanel integration", () => {
  it("renders ReferralPanel with user's public key", () => {
    renderForm({ userKey: VALID_USER });
    const panel = screen.getByTestId("referral-panel");
    expect(panel).toBeInTheDocument();
    expect(panel).toHaveTextContent(VALID_USER);
  });
});

// ---------------------------------------------------------------------------
// Subscription confirmation summary tests
// ---------------------------------------------------------------------------

describe("SubscribeForm confirmation summary", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBuildSubscribeTx.mockResolvedValue("mock-xdr");
    mockGetAllowance.mockResolvedValue(1_000_000_000n);
    mockGetProtocolFee.mockResolvedValue({ collector: "GCOLLECTOR", bps: 100 });
  });

  async function fillForm(trialDays?: string) {
    await userEvent.type(screen.getByTestId("merchant-input"), VALID_MERCHANT);
    await userEvent.type(screen.getByTestId("amount-input"), "5");
    if (trialDays) {
      await userEvent.type(screen.getByTestId("trial-days-input"), trialDays);
    }
    await waitFor(() => expect(screen.getByRole("button", { name: /subscribe/i })).toBeEnabled());
  }

  it("shows gross amount, protocol fee, interval, trial and first charge before signing", async () => {
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    render(<SubscribeForm userKey={VALID_USER} onSign={onSign} onSuccess={vi.fn()} />);
    await fillForm("3");

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));

    expect(await screen.findByTestId("subscribe-summary")).toBeInTheDocument();
    expect(screen.getByTestId("summary-gross")).toHaveTextContent("5.0000000 XLM");
    expect(screen.getByTestId("summary-fee")).toHaveTextContent("0.0500000 XLM");
    expect(screen.getByTestId("summary-net")).toHaveTextContent("4.9500000 XLM");
    expect(screen.getByTestId("summary-interval")).toHaveTextContent("Monthly");
    expect(screen.getByTestId("summary-trial")).toHaveTextContent("3 day(s)");
    expect(screen.getByTestId("summary-first-charge").textContent).toBeTruthy();
    expect(mockBuildSubscribeTx).not.toHaveBeenCalled();
    expect(onSign).not.toHaveBeenCalled();
  });

  it("warns when the allowance is below the gross charge", async () => {
    mockGetAllowance.mockResolvedValue(1n);
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    render(<SubscribeForm userKey={VALID_USER} onSign={onSign} onSuccess={vi.fn()} />);
    await fillForm();

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));

    expect(await screen.findByTestId("summary-allowance-warning")).toHaveTextContent(
      /allowance.*below the gross charge/i
    );
    expect(onSign).not.toHaveBeenCalled();
  });

  it("returns to the form without signing when the summary is cancelled", async () => {
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    render(<SubscribeForm userKey={VALID_USER} onSign={onSign} onSuccess={vi.fn()} />);
    await fillForm();

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));
    expect(await screen.findByTestId("subscribe-summary")).toBeInTheDocument();
    await userEvent.click(screen.getByTestId("subscribe-cancel"));

    expect(screen.queryByTestId("subscribe-summary")).not.toBeInTheDocument();
    expect(mockBuildSubscribeTx).not.toHaveBeenCalled();
    expect(onSign).not.toHaveBeenCalled();
  });

  it("passes trial days as seconds when the confirmed subscription is signed", async () => {
    const onSign = vi.fn().mockResolvedValue("mock-hash");
    render(<SubscribeForm userKey={VALID_USER} onSign={onSign} onSuccess={vi.fn()} />);
    await fillForm("3");

    await userEvent.click(screen.getByRole("button", { name: /subscribe/i }));
    await confirmSummary();

    await waitFor(() => expect(mockBuildSubscribeTx).toHaveBeenCalled());
    expect(mockBuildSubscribeTx.mock.calls[0][7]).toBe(259200n);
    expect(onSign).toHaveBeenCalledWith("mock-xdr");
  });
});

describe("SubscribeForm referral link pre-fill", () => {
  function setSearch(search: string) {
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, search },
    });
  }

  beforeEach(() => {
    vi.clearAllMocks();
    mockServer.getAccount.mockResolvedValue({});
    setSearch("");
  });

  afterEach(() => setSearch(""));

  it("pre-fills the referrer and merchant from a valid link", () => {
    setSearch(`?ref=${VALID_REFERRER}&merchant=${VALID_MERCHANT}`);
    renderForm();

    expect(screen.getByTestId("referrer-input")).toHaveValue(VALID_REFERRER);
    expect(screen.getByTestId("merchant-input")).toHaveValue(VALID_MERCHANT);
    expect(screen.getByTestId("referrer-from-link")).toHaveTextContent("Referred by");
    expect(screen.queryByTestId("referral-link-notice")).not.toBeInTheDocument();
  });

  it("shows the referrer error and blocks submission for a self-referral link", async () => {
    setSearch(`?ref=${VALID_USER}&merchant=${VALID_MERCHANT}`);
    renderForm();

    await userEvent.type(screen.getByTestId("amount-input"), "5");

    await waitFor(() => {
      expect(screen.getByTestId("referrer-error")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /subscribe/i })).toBeDisabled();
    });
    expect(screen.getByTestId("referral-link-notice")).toHaveTextContent(
      /cannot refer yourself/i
    );
  });

  it("ignores invalid link addresses with a notice", () => {
    setSearch("?ref=not-valid&merchant=not-valid");
    renderForm();

    expect(screen.getByTestId("referral-link-notice")).toHaveTextContent(
      /ignored invalid referral address/i
    );
    expect(screen.getByTestId("referral-link-notice")).toHaveTextContent(
      /ignored invalid merchant address/i
    );
    expect(screen.getByTestId("referrer-input")).toHaveValue("");
    expect(screen.getByTestId("merchant-input")).toHaveValue("");
  });
});
