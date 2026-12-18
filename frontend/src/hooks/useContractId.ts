import { useState, useEffect } from "react";
import { StrKey } from "@stellar/stellar-sdk";

interface UseContractIdResult {
  contractId: string;
  valid: boolean;
  error: string | null;
}

function isValidContractIdShape(id: string): boolean {
  return (
    typeof id === "string" && id.startsWith("C") && id.length === 56 && /^[A-Z0-9]+$/i.test(id)
  );
}

/**
 * Reads and validates the configured Soroban contract id from the
 * `VITE_CONTRACT_ID` environment variable.
 *
 * On mount, the hook reads `import.meta.env.VITE_CONTRACT_ID`, checks that it
 * has the shape of a contract address (starts with `C`, 56 characters,
 * alphanumeric) and validates it with `StrKey.isValidContract`. If the variable
 * is missing or invalid, `valid` is `false` and `error` describes the problem.
 *
 * @returns An object containing:
 * - `contractId`: the validated contract id, or an empty string when invalid/missing.
 * - `valid`: `true` when the configured contract id is a valid Soroban contract address.
 * - `error`: a human-readable error message, or `null` when the id is valid.
 *
 * @remarks
 * Side effects: reads `import.meta.env.VITE_CONTRACT_ID` and runs validation
 * with `StrKey` once on mount (empty dependency array). State updates occur
 * asynchronously after the initial render.
 *
 * @example
 * ```tsx
 * function ContractStatus() {
 *   const { contractId, valid, error } = useContractId();
 *
 *   if (!valid) return <p>Invalid contract: {error}</p>;
 *   return <p>Contract: {contractId}</p>;
 * }
 * ```
 */
export function useContractId(): UseContractIdResult {
  const [contractId, setContractId] = useState<string>("");
  const [valid, setValid] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  return { contractId, valid, error };
}