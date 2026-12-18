import { useState, useEffect } from "react";
import { StrKey } from "@stellar/stellar-sdk";
import { SUPPORTED_CONTRACT_VERSION } from "../constants";

export interface ContractVersionInfo {
  version: string;
  major: number;
  minor: number;
  patch: number;
}

export type VersionCompatibility =
  | "compatible"
  | "minor-mismatch"
  | "incompatible-major"
  | "unknown";

interface UseContractIdResult {
  contractId: string;
  valid: boolean;
  error: string | null;
  contractVersion: ContractVersionInfo | null;
  versionCompatibility: VersionCompatibility;
  supportedVersion: string;
}

function isValidContractIdShape(id: string): boolean {
  return (
    typeof id === "string" && id.startsWith("C") && id.length === 56 && /^[A-Z0-9]+$/i.test(id)
  );
}

function parseVersion(raw: string): ContractVersionInfo | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
  if (!match) return null;
  const major = Number(match[1]);
  const minor = Number(match[2]);
  const patch = match[3] !== undefined ? Number(match[3]) : 0;
  if ([major, minor, patch].some((n) => Number.isNaN(n))) return null;
  return { version: `${major}.${minor}.${patch}`, major, minor, patch };
}

function classifyCompatibility(
  actual: ContractVersionInfo | null,
  supported: ContractVersionInfo | null
): VersionCompatibility {
  if (!actual || !supported) return "unknown";
  if (actual.major !== supported.major) return "incompatible-major";
  if (actual.minor < supported.minor || actual.minor > supported.minor) return "minor-mismatch";
  return "compatible";
}

// Module-level cache keyed by contract id so the version is read once per contract id.
const versionCache = new Map<string, Promise<ContractVersionInfo | null>>();

async function fetchContractVersion(contractId: string): Promise<ContractVersionInfo | null> {
  const cached = versionCache.get(contractId);
  if (cached) return cached;

  const promise = (async () => {
    try {
      const { Contract, rpc } = await import("@stellar/stellar-sdk");
      const rpcUrl = import.meta.env.VITE_RPC_URL || "https://soroban-testnet.stellar.org";
      const networkPassphrase =
        import.meta.env.VITE_NETWORK_PASSPHRASE || "Test SDF Network ; September 2015";
      const server = new rpc.Server(rpcUrl);
      const contract = new Contract(contractId);
      const result = await server.simulateTransaction(
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        new (await import("@stellar/stellar-sdk")).TransactionBuilder(
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          new (await import("@stellar/stellar-sdk")).Account(
            "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
            "0"
          ),
          {
            fee: "100",
            networkPassphrase,
          }
        )
          .addOperation(contract.call("get_version"))
          .setTimeout(0)
          .build()
      );

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const sim: any = result;
      if (!sim || sim.error || !sim.result) return null;
      const retVal = sim.result.retval;
      if (!retVal) return null;
      const raw = typeof retVal === "string" ? retVal : retVal.toString?.() ?? String(retVal);
      return parseVersion(raw);
    } catch {
      return null;
    }
  })();

  versionCache.set(contractId, promise);
  return promise;
}

/**
 * useContractId - Reads and validates the configured Soroban contract id,
 * and reads the connected contract's version once per contract id.
 */
export function useContractId(): UseContractIdResult {
  const [contractId, setContractId] = useState<string>("");
  const [valid, setValid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [contractVersion, setContractVersion] = useState<ContractVersionInfo | null>(null);

  const supportedParsed = parseVersion(SUPPORTED_CONTRACT_VERSION);
  const supportedVersion = supportedParsed?.version ?? SUPPORTED_CONTRACT_VERSION;

  useEffect(() => {
    const id = import.meta.env.VITE_CONTRACT_ID;

    if (!id) {
      setError("VITE_CONTRACT_ID environment variable is not set");
      setValid(false);
      return;
    }

    if (!isValidContractIdShape(id) || !StrKey.isValidContract(id)) {
      setError("VITE_CONTRACT_ID is not a valid Soroban contract address");
      setValid(false);
      return;
    }

    setContractId(id);
    setValid(true);
    setError(null);
  }, []);

  useEffect(() => {
    if (!valid || !contractId) return;

    let cancelled = false;
    fetchContractVersion(contractId).then((info) => {
      if (!cancelled) setContractVersion(info);
    });

    return () => {
      cancelled = true;
    };
  }, [valid, contractId]);

  const versionCompatibility = classifyCompatibility(contractVersion, supportedParsed);

  return {
    contractId,
    valid,
    error,
    contractVersion,
    versionCompatibility,
    supportedVersion,
  };
}