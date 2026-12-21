/**
 * Builder tests for the #1621/#1622 mutations:
 *   set_metadata, clear_metadata (Issue #1622)
 *   extend_trial (Issue #1621)
 *
 * Mirrors stellar.builders.test.ts: the RPC layer is mocked, but Contract is
 * the real @stellar/stellar-sdk class, so `contract.call(method, ...args)`
 * produces real ScVal-bearing operations we can inspect via a spy — proving
 * the correct method name and argument encoding are actually being sent.
 */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { Account, Address, Contract, nativeToScVal } from "@stellar/stellar-sdk";
import { assembleTransaction } from "@stellar/stellar-sdk/rpc";

// ── Mock RPC layer — same pattern as stellar.builders.test.ts ─────────────────
vi.mock("@stellar/stellar-sdk/rpc", () => {
  return {
    Server: class {
      getEvents = vi.fn();
      simulateTransaction = vi.fn();
      getAccount = vi.fn().mockResolvedValue({ id: "mock-account" });
      getHealth = vi.fn().mockResolvedValue({});
      getTransaction = vi.fn();
    },
    assembleTransaction: vi.fn(),
  };
});

// `services/rpc.ts` reads `import.meta.env.VITE_CONTRACT_ID` at module-load
// time, so it must be set before the module is first evaluated. Import
// statically-evaluated modules only after that assignment — hence the dynamic
// imports in beforeAll below (same rationale as stellar.builders.test.ts).
const MOCK_CONTRACT_ID = "CAAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQCAIBAEAQC526";
import.meta.env.VITE_CONTRACT_ID = MOCK_CONTRACT_ID;

const USER = "GABQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQGAYDAMBQHGPC";
const MERCHANT = "GACQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKBIFAUCQKG7N";

function addressVal(addr: string) {
  return nativeToScVal(Address.fromString(addr), { type: "address" });
}

let builders: typeof import("../services/builders");
let rpc: typeof import("../services/rpc");

beforeAll(async () => {
  builders = await import("../services/builders");
  rpc = await import("../services/rpc");
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
let callSpy: any;

beforeAll(() => {
  callSpy = vi.spyOn(Contract.prototype, "call");
});

const getAccountMock = () => rpc.server.getAccount as ReturnType<typeof vi.fn>;
const simulateTransactionMock = () =>
  rpc.server.simulateTransaction as ReturnType<typeof vi.fn>;
const assembleTransactionMock = vi.mocked(assembleTransaction);

beforeEach(() => {
  vi.clearAllMocks();
  // TransactionBuilder.build() needs a real Account-shaped object.
  getAccountMock().mockResolvedValue(new Account(USER, "0"));
  assembleTransactionMock.mockReturnValue({ toXDR: () => "signed-xdr-stub" } as any);
  simulateTransactionMock().mockResolvedValue({ result: {} });
});

// ── buildSetMetadataTx (#1622) ────────────────────────────────────────────────

describe("buildSetMetadataTx", () => {
  it("calls set_metadata with the subscriber address and the label string", async () => {
    const result = await builders.buildSetMetadataTx(USER, "Premium Plan");

    expect(result).toBe("signed-xdr-stub");
    // Sourced from — and authorized by — the subscriber.
    expect(getAccountMock()).toHaveBeenCalledWith(USER);
    expect(callSpy).toHaveBeenCalledTimes(1);

    const [method, arg0, arg1] = callSpy.mock.calls[0];
    expect(method).toBe("set_metadata");
    expect((arg0 as any).toXDR("base64")).toBe(addressVal(USER).toXDR("base64"));
    expect((arg1 as any).toXDR("base64")).toBe(
      nativeToScVal("Premium Plan", { type: "string" }).toXDR("base64")
    );
  });

  it("rejects when simulation returns an error (e.g. label too long, error 14)", async () => {
    simulateTransactionMock().mockResolvedValue({
      error: "set_metadata: error(Contract, #14)",
    });

    await expect(builders.buildSetMetadataTx(USER, "x".repeat(65))).rejects.toThrow(
      "set_metadata: error(Contract, #14)"
    );
  });
});

// ── buildClearMetadataTx (#1622) ──────────────────────────────────────────────

describe("buildClearMetadataTx", () => {
  it("calls clear_metadata with the subscriber address", async () => {
    const result = await builders.buildClearMetadataTx(USER);

    expect(result).toBe("signed-xdr-stub");
    expect(getAccountMock()).toHaveBeenCalledWith(USER);
    expect(callSpy).toHaveBeenCalledTimes(1);

    const [method, arg0] = callSpy.mock.calls[0];
    expect(method).toBe("clear_metadata");
    expect((arg0 as any).toXDR("base64")).toBe(addressVal(USER).toXDR("base64"));
  });

  it("rejects when simulation returns an error", async () => {
    simulateTransactionMock().mockResolvedValue({ error: "clear_metadata: rpc unavailable" });

    await expect(builders.buildClearMetadataTx(USER)).rejects.toThrow(
      "clear_metadata: rpc unavailable"
    );
  });
});

// ── buildExtendTrialTx (#1621) ────────────────────────────────────────────────

describe("buildExtendTrialTx", () => {
  it("calls extend_trial with the subscriber address and additional seconds as u64, sourced from the caller", async () => {
    const additionalSeconds = BigInt(5 * 24 * 60 * 60); // 5 days
    const result = await builders.buildExtendTrialTx(MERCHANT, USER, additionalSeconds);

    expect(result).toBe("signed-xdr-stub");
    // The caller (merchant wallet) funds and sources the transaction; the
    // contract additionally requires the subscriber's authorization.
    expect(getAccountMock()).toHaveBeenCalledWith(MERCHANT);
    expect(callSpy).toHaveBeenCalledTimes(1);

    const [method, arg0, arg1] = callSpy.mock.calls[0];
    expect(method).toBe("extend_trial");
    expect((arg0 as any).toXDR("base64")).toBe(addressVal(USER).toXDR("base64"));
    expect((arg1 as any).toXDR("base64")).toBe(
      nativeToScVal(additionalSeconds, { type: "u64" }).toXDR("base64")
    );
  });

  it("rejects when simulation surfaces the trial-extension bound (error 48)", async () => {
    simulateTransactionMock().mockResolvedValue({
      error: "extend_trial: error(Contract, #48)",
    });

    await expect(
      builders.buildExtendTrialTx(MERCHANT, USER, BigInt(91 * 24 * 60 * 60))
    ).rejects.toThrow("extend_trial: error(Contract, #48)");
  });
});
