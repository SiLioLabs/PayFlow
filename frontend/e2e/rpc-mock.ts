import type { Page, Route } from "@playwright/test";
import { TEST_USER_KEY, TEST_MERCHANT_KEY } from "./wallet-mock";

export interface MockSubscriptionState {
  hasSubscription: boolean;
  isPaused: boolean;
  merchant: string;
  amount: string;
  interval: number;
  /** Whether the subscription has been cancelled. */
  isCancelled?: boolean;
  /** Number of pay-per-use charges recorded. */
  chargeCount?: number;
  /** Merchant entries shown on the merchant dashboard. */
  merchants?: Array<{ address: string; name: string; totalReceived: string }>;
  /** Current admin fee proposal (in basis points). */
  feeProposalBps?: number;
  /** Whether a fee proposal is pending approval. */
  feeProposalPending?: boolean;
  /** Last contract method invoked via simulateTransaction. */
  lastMethod?: string;
}

/**
 * Sets up network interceptors for Soroban RPC JSON-RPC 2.0 endpoints
 * and Horizon REST endpoints.
 */
export async function mockSorobanRpc(page: Page, state: MockSubscriptionState) {
  // Mock Horizon account balances
  await page.route("**/horizon*/**", async (route: Route) => {
    const url = route.request().url();
    if (url.includes(`/accounts/${TEST_USER_KEY}`)) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: TEST_USER_KEY,
          sequence: "1000",
          balances: [
            { asset_type: "native", balance: "150.0000000" },
          ],
        }),
      });
      return;
    }
    await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
  });

  // Mock Soroban JSON-RPC calls
  await page.route("**/soroban*/**", async (route: Route) => {
    const req = route.request();
    if (req.method() !== "POST") {
      await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      return;
    }

    let json: any = {};
    try {
      json = req.postDataJSON() || {};
    } catch {
      json = {};
    }

    const { id, method } = json;

    // Track the contract method being simulated so sendTransaction can
    // apply the matching state transition.
    const contractMethod: string | undefined = json?.params?.contractMethod;

    switch (method) {
      case "getHealth":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ jsonrpc: "2.0", id, result: { status: "healthy" } }),
        });
        return;

      case "getAccount":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: { id: TEST_USER_KEY, sequence: "1000" },
          }),
        });
        return;

      case "simulateTransaction": {
        if (contractMethod) {
          state.lastMethod = contractMethod;
        }
        const retval = buildContractReturnValue(state, contractMethod);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              status: "SUCCESS",
              minResourceFee: "100",
              transactionData: "AAAAAA==",
              events: [],
              results: [
                {
                  auth: [],
                  xdr: retval,
                },
              ],
            },
          }),
        });
        return;
      }

      case "sendTransaction": {
        applyStateTransition(state, contractMethod ?? state.lastMethod);
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              status: "PENDING",
              hash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
            },
          }),
        });
        return;
      }

      case "getTransaction":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              status: "SUCCESS",
              events: [],
            },
          }),
        });
        return;

      case "getLatestLedger":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              id: "ledger-100",
              sequence: 100,
              protocolVersion: 21,
            },
          }),
        });
        return;

      case "getNetwork":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              friendbotUrl: "http://localhost:8000/friendbot",
              passphrase: "Test SDF Network ; September 2015",
              protocolVersion: 21,
            },
          }),
        });
        return;

      case "getFeeStats":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              sorobanInclusionFee: {
                max: "1000",
                min: "100",
                mode: "100",
                p10: "100",
                p20: "100",
                p30: "100",
                p40: "100",
                p50: "100",
                p60: "100",
                p70: "100",
                p80: "100",
                p90: "100",
                p95: "100",
                p99: "100",
              },
              inclusionFee: {
                max: "1000",
                min: "100",
                mode: "100",
                p10: "100",
                p20: "100",
                p30: "100",
                p40: "100",
                p50: "100",
                p60: "100",
                p70: "100",
                p80: "100",
                p90: "100",
                p95: "100",
                p99: "100",
              },
              latestLedger: 100,
            },
          }),
        });
        return;

      case "getLedgerEntries":
      case "getContractData":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              entries: [
                {
                  key: "contractData",
                  xdr: buildContractReturnValue(state, contractMethod),
                  lastModifiedLedgerSeq: 100,
                  liveUntilLedgerSeq: 1000,
                },
              ],
              latestLedger: 100,
            },
          }),
        });
        return;

      case "getEvents":
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id,
            result: {
              events: [],
              latestLedger: 100,
            },
          }),
        });
        return;

      default:
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ jsonrpc: "2.0", id, result: {} }),
        });
    }
  });
}

/**
 * Builds a realistic (base64-encoded JSON) contract return value for the
 * given contract method based on the current mock state.
 */
function buildContractReturnValue(
  state: MockSubscriptionState,
  contractMethod?: string,
): string {
  const encode = (value: unknown) =>
    Buffer.from(JSON.stringify(value), "utf8").toString("base64");

  switch (contractMethod) {
    case "get_subscription":
    case "getSubscription":
    case "subscription_status":
      return encode({
        hasSubscription: state.hasSubscription,
        isPaused: state.isPaused,
        isCancelled: state.isCancelled ?? false,
        merchant: state.merchant,
        amount: state.amount,
        interval: state.interval,
      });

    case "get_merchants":
    case "getMerchants":
    case "list_merchants":
      return encode({
        merchants:
          state.merchants ?? [
            {
              address: TEST_MERCHANT_KEY,
              name: "Test Merchant",
              totalReceived: "0",
            },
          ],
      });

    case "get_fee_proposal":
    case "getFeeProposal":
    case "fee_proposal":
      return encode({
        feeBps: state.feeProposalBps ?? 250,
        pending: state.feeProposalPending ?? false,
      });

    case "pay_per_use":
    case "payPerUse":
    case "charge":
      return encode({
        success: true,
        chargeCount: state.chargeCount ?? 0,
      });

    default:
      return encode({ ok: true });
  }
}

/**
 * Applies the state transition corresponding to a successful transaction
 * so subsequent reads reflect the new state.
 */
function applyStateTransition(
  state: MockSubscriptionState,
  contractMethod?: string,
): void {
  switch (contractMethod) {
    case "pause_subscription":
    case "pauseSubscription":
    case "pause":
      state.isPaused = true;
      break;

    case "resume_subscription":
    case "resumeSubscription":
    case "resume":
      state.isPaused = false;
      break;

    case "cancel_subscription":
    case "cancelSubscription":
    case "cancel":
      state.isCancelled = true;
      state.hasSubscription = false;
      state.isPaused = false;
      break;

    case "pay_per_use":
    case "payPerUse":
    case "charge":
      state.chargeCount = (state.chargeCount ?? 0) + 1;
      break;

    case "propose_fee":
    case "proposeFee":
    case "set_fee":
      state.feeProposalPending = true;
      break;

    case "approve_fee":
    case "approveFee":
      state.feeProposalPending = false;
      break;

    default:
      break;
  }
}
