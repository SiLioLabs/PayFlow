/**
 * lib/build-info.ts: populate the payflow_build_info gauge.
 *
 * The keeper version comes from scripts/package.json. The contract id is the
 * configured CONTRACT_ID. The contract release version (`get_version`) and the
 * storage schema version (`get_schema_version`) are read from the contract by
 * simulation and refreshed periodically, so a contract upgrade shows up
 * without restarting the keeper. A failed read keeps the last good labels.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { BASE_FEE, Contract, TransactionBuilder, scValToNative } from "@stellar/stellar-sdk";
import { setBuildInfo } from "../metrics-server.js";

export interface ContractVersions {
  contractVersion: string | null;
  schemaVersion: number | string | null;
}

export type ContractVersionFetcher = () => Promise<ContractVersions>;

export const DEFAULT_BUILD_INFO_REFRESH_MS = 5 * 60 * 1000;

/** `version` from scripts/package.json, or "unknown" when unreadable. */
export function readKeeperVersion(
  packageJsonPath: string = fileURLToPath(new URL("../package.json", import.meta.url))
): string {
  try {
    const parsed = JSON.parse(readFileSync(packageJsonPath, "utf8")) as { version?: unknown };
    return typeof parsed.version === "string" && parsed.version ? parsed.version : "unknown";
  } catch {
    return "unknown";
  }
}

/** Read the contract labels once and publish them. Never throws. */
export async function refreshBuildInfo(fetchVersions: ContractVersionFetcher): Promise<boolean> {
  try {
    const { contractVersion, schemaVersion } = await fetchVersions();
    setBuildInfo({
      ...(contractVersion !== null ? { contractVersion } : {}),
      ...(schemaVersion !== null ? { schemaVersion } : {}),
    });
    return contractVersion !== null || schemaVersion !== null;
  } catch {
    return false;
  }
}

/**
 * Publish build info now and keep refreshing it. Returns a stop function.
 * The timer is unref'd so it never keeps the process alive.
 */
export function startBuildInfoRefresh(options: {
  keeperVersion?: string;
  contractId: string;
  fetchVersions: ContractVersionFetcher;
  intervalMs?: number;
}): () => void {
  setBuildInfo({
    keeperVersion: options.keeperVersion ?? readKeeperVersion(),
    contractId: options.contractId || "unknown",
  });
  void refreshBuildInfo(options.fetchVersions);
  const timer = setInterval(
    () => void refreshBuildInfo(options.fetchVersions),
    options.intervalMs ?? DEFAULT_BUILD_INFO_REFRESH_MS
  );
  timer.unref?.();
  return () => clearInterval(timer);
}

/** The slice of the RPC server the fetcher needs (satisfied by MultiEndpointServer). */
export interface VersionRpc {
  getAccount(address: string): Promise<any>;
  simulateTransaction(tx: any): Promise<any>;
}

/** Simulate a read-only, argument-less contract call; null when it fails. */
async function simulateView(
  rpc: VersionRpc,
  contract: Contract,
  method: string,
  networkPassphrase: string,
  sourceAccount: string
): Promise<unknown | null> {
  try {
    const account = await rpc.getAccount(sourceAccount);
    const tx = new TransactionBuilder(account, { fee: BASE_FEE, networkPassphrase })
      .addOperation(contract.call(method))
      .setTimeout(30)
      .build();
    const sim = await rpc.simulateTransaction(tx);
    if ("error" in sim) return null;
    const retval = sim.result?.retval;
    return retval ? scValToNative(retval) : null;
  } catch {
    return null;
  }
}

/** Build a fetcher that reads `get_version` and `get_schema_version` from the contract. */
export function createContractVersionFetcher(params: {
  rpc: VersionRpc;
  contractId: string;
  networkPassphrase: string;
  sourceAccount: string;
}): ContractVersionFetcher {
  const contract = new Contract(params.contractId);
  return async () => {
    const [version, schema] = await Promise.all([
      simulateView(params.rpc, contract, "get_version", params.networkPassphrase, params.sourceAccount),
      simulateView(params.rpc, contract, "get_schema_version", params.networkPassphrase, params.sourceAccount),
    ]);
    return {
      contractVersion: typeof version === "string" ? version : null,
      schemaVersion: typeof schema === "number" || typeof schema === "bigint" ? Number(schema) : null,
    };
  };
}
