/**
 * lib/wasm-deploy.ts: pre-upload WASM size check and constructor-aware deploy.
 *
 * - `checkWasmSize` fails before any upload when the WASM exceeds Soroban's
 *   128 KiB upload limit, and reports the headroom either way.
 * - `deployContract` uploads, then deploys. When the WASM exports
 *   `__constructor`, initialization arguments go to the deploy call so there
 *   is no window between deploy and init. Otherwise it falls back to a
 *   separate `initialize` invoke and reports loudly if that step fails.
 *
 * All CLI access goes through an injectable runner so tests never shell out.
 */

import * as fs from "node:fs";
import { execFile } from "node:child_process";

/** Soroban's maximum size for an uploaded contract WASM (128 KiB). */
export const WASM_SIZE_LIMIT_BYTES = 128 * 1024;
/** Headroom below which the size check warns (5% of the limit). */
export const WASM_HEADROOM_WARN_BYTES = Math.floor(WASM_SIZE_LIMIT_BYTES * 0.05);

export type SizeStatus = "pass" | "warn" | "fail";

export interface WasmSizeResult {
  status: SizeStatus;
  sizeBytes: number | null;
  limitBytes: number;
  /** limit - size; negative when over the limit. */
  headroomBytes: number | null;
  message: string;
}

function fmtKiB(bytes: number): string {
  return `${(bytes / 1024).toFixed(2)} KiB`;
}

/** Compare a WASM file's size with the upload limit. */
export function checkWasmSize(
  wasmPath: string | undefined,
  limitBytes: number = WASM_SIZE_LIMIT_BYTES
): WasmSizeResult {
  if (!wasmPath || !fs.existsSync(wasmPath)) {
    return {
      status: "fail",
      sizeBytes: null,
      limitBytes,
      headroomBytes: null,
      message: `Cannot check size: WASM file not found (${wasmPath ?? "no path"})`,
    };
  }
  const sizeBytes = fs.statSync(wasmPath).size;
  const headroomBytes = limitBytes - sizeBytes;
  if (headroomBytes < 0) {
    return {
      status: "fail",
      sizeBytes,
      limitBytes,
      headroomBytes,
      message:
        `WASM is ${fmtKiB(sizeBytes)}, which is ${fmtKiB(-headroomBytes)} over the ` +
        `${fmtKiB(limitBytes)} upload limit. Upload would be rejected; shrink the contract first.`,
    };
  }
  const near = headroomBytes < WASM_HEADROOM_WARN_BYTES;
  return {
    status: near ? "warn" : "pass",
    sizeBytes,
    limitBytes,
    headroomBytes,
    message:
      `WASM is ${fmtKiB(sizeBytes)} of ${fmtKiB(limitBytes)} (${fmtKiB(headroomBytes)} headroom)` +
      (near ? "; close to the limit" : ""),
  };
}

/** True when the WASM exports a `__constructor` function (Soroban constructor). */
export function wasmHasConstructor(wasmPath: string): boolean {
  return fs.readFileSync(wasmPath).includes(Buffer.from("__constructor"));
}

/** Runs the `stellar` CLI with the given arguments and returns trimmed stdout. */
export type CliRunner = (args: string[]) => Promise<string>;

export const stellarCli: CliRunner = (args) =>
  new Promise((resolve, reject) => {
    execFile("stellar", args, { maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`stellar ${args[0] ?? ""} failed: ${(stderr || err.message).trim()}`));
      else resolve(stdout.trim());
    });
  });

export interface DeployOptions {
  wasmPath: string;
  source: string;
  rpcUrl: string;
  networkPassphrase: string;
  /** Arguments for the constructor or `initialize`, e.g. { token: "C...", admin: "G..." }. */
  initArgs: Record<string, string>;
}

export interface DeployResult {
  contractId: string;
  wasmHash: string;
  /** "constructor" when args went to deploy; "initialize" when a second call was needed. */
  initMethod: "constructor" | "initialize";
  size: WasmSizeResult;
}

/** Error raised when a deploy succeeded but initialization did not. */
export class InitAfterDeployError extends Error {
  constructor(
    readonly contractId: string,
    cause: string
  ) {
    super(
      `Contract ${contractId} was deployed but initialize failed: ${cause}. ` +
        `It is UNINITIALIZED and anyone could initialize it; run initialize now or abandon this contract id.`
    );
    this.name = "InitAfterDeployError";
  }
}

function toCliArgs(initArgs: Record<string, string>): string[] {
  return Object.entries(initArgs).flatMap(([k, v]) => [`--${k}`, v]);
}

/** Upload then deploy, using constructor arguments when the contract provides `__constructor`. */
export async function deployContract(
  options: DeployOptions,
  run: CliRunner = stellarCli
): Promise<DeployResult> {
  const size = checkWasmSize(options.wasmPath);
  if (size.status === "fail") throw new Error(size.message);

  const net = [
    "--source", options.source,
    "--rpc-url", options.rpcUrl,
    "--network-passphrase", options.networkPassphrase,
  ];

  const wasmHash = await run(["contract", "upload", "--wasm", options.wasmPath, ...net]);
  if (!wasmHash) throw new Error("stellar contract upload returned no WASM hash");

  const initArgs = toCliArgs(options.initArgs);

  if (wasmHasConstructor(options.wasmPath)) {
    const contractId = await run(["contract", "deploy", "--wasm-hash", wasmHash, ...net, "--", ...initArgs]);
    if (!contractId) throw new Error("stellar contract deploy returned no contract id");
    return { contractId, wasmHash, initMethod: "constructor", size };
  }

  const contractId = await run(["contract", "deploy", "--wasm-hash", wasmHash, ...net]);
  if (!contractId) throw new Error("stellar contract deploy returned no contract id");
  try {
    await run(["contract", "invoke", "--id", contractId, ...net, "--", "initialize", ...initArgs]);
  } catch (err) {
    throw new InitAfterDeployError(contractId, (err as Error).message);
  }
  return { contractId, wasmHash, initMethod: "initialize", size };
}
