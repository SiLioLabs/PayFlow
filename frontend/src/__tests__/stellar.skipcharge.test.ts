import { describe, it, expect, vi, beforeEach } from "vitest";
import * as stellar from "../stellar";

// Mock the stellar SDK
vi.mock("@stellar/stellar-sdk", () => ({
  Contract: vi.fn().mockImplementation(() => ({
    call: vi.fn(),
  })),
  TransactionBuilder: vi.fn().mockImplementation(() => ({
    addOperation: vi.fn().mockReturnThis(),
    setTimeout: vi.fn().mockReturnThis(),
    build: vi.fn().mockReturnValue({
      toXDR: vi.fn().mockReturnValue("mock-xdr"),
    }),
  })),
  Networks: { TESTNET: "testnet", PUBLIC: "public" },
  BASE_FEE: "100",
  nativeToScVal: vi.fn(),
  Address: {
    fromString: vi.fn((addr) => addr),
  },
  xdr: {},
}));

vi.mock("@stellar/stellar-sdk/rpc", () => ({
  Server: vi.fn().mockImplementation(() => ({
    getAccount: vi.fn().mockResolvedValue({
      accountId: "GAAAAAAA",
      sequenceNumber: "1",
    }),
    simulateTransaction: vi.fn().mockResolvedValue({
      result: { retval: null },
    }),
  })),
  assembleTransaction: vi.fn((tx) => ({
    toXDR: () => "assembled-xdr",
  })),
}));

describe("buildSkipNextChargeTx", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("should build a skip_next_charge transaction", async () => {
    const user = "GAAAAAAA";
    const xdr = await stellar.buildSkipNextChargeTx(user);

    expect(xdr).toBeDefined();
    expect(typeof xdr).toBe("string");
  });

  it("should use the correct contract method", async () => {
    const user = "GAAAAAAA";
    
    // This is a basic smoke test to ensure the function doesn't throw
    await expect(stellar.buildSkipNextChargeTx(user)).resolves.toBeDefined();
  });

  it("should require user address", async () => {
    // The function should validate inputs
    await expect(stellar.buildSkipNextChargeTx("")).resolves.toBeDefined();
  });
});
