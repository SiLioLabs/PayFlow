#!/usr/bin/env tsx
/**
 * onboard-merchant.ts — Admin merchant onboarding automation for FlowPay.
 *
 * Usage:
 *   npx tsx scripts/onboard-merchant.ts G... [--contractId <contractId>] [--rpcUrl <rpcUrl>] [--dry-run]
 *   npx tsx scripts/onboard-merchant.ts --batch merchants.csv [--contractId <contractId>] [--rpcUrl <rpcUrl>] [--dry-run]
 *
 * CLI Overrides:
 *   --contractId <contractId>               Optional. Override the default manifest contractId.
 *   --rpcUrl <rpcUrl>                       Optional. Override the default manifest rpcUrl.
 *   --dry-run                               Optional. Simulate whitelist checks and report the
 *                                           exact `whitelist_batch_add` operation without submitting.
 *
 * Environment:
 *   ADMIN_SECRET_KEY                         Required. Admin secret for signed whitelist txs.
 *   MERCHANT_ONBOARD_WEBHOOK_URL             Optional. Webhook to notify after onboarding.
 */

import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { MultiEndpointServer } from "./rpc-client.js";
import {
  appendJsonLine,
  addressToScVal,
  createServer,
  invokeContract,
  isValidStellarAddress,
  loadSorobanConfig,
  projectPath,
  readContractValue,
  simulateRead,
  vecAddressToScVal,
  readJsonFile,
  SorobanConfig,
} from "./soroban-admin.js";
import { ManifestSchema } from "./config.js";

interface CliArgs {
  address?: string;
  batchFile?: string;
  contractId?: string;
  rpcUrl?: string;
  dryRun?: boolean;
}

export interface OnboardOptions {
  dryRun?: boolean;
}

interface MerchantOutcome {
  address: string;
  status: "onboarded" | "already_whitelisted" | "frozen" | "invalid";
  txHash: string | null;
  message: string;
}

/**
 * Onboarding log location. MERCHANT_LOG_PATH overrides the default so tests
 * (and operators) never have to write into the tracked scripts/data/ directory.
 */
function merchantLogPath(): string {
  return process.env.MERCHANT_LOG_PATH ?? projectPath("data", "merchants.jsonl");
}

export function parseArgs(argv: string[]): CliArgs {
  let address: string | undefined;
  let batchFile: string | undefined;
  let contractId: string | undefined;
  let rpcUrl: string | undefined;
  let dryRun = false;

  for (let i = 2; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--batch") {
      batchFile = argv[++i];
    } else if (arg === "--contractId") {
      contractId = argv[++i];
    } else if (arg === "--rpcUrl") {
      rpcUrl = argv[++i];
    } else if (arg === "--dry-run") {
      dryRun = true;
    } else if (!arg.startsWith("--") && !address) {
      address = arg;
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!address && !batchFile) {
    throw new Error("Provide a merchant address or --batch merchants.csv.");
  }

  return { address, batchFile, contractId, rpcUrl, dryRun };
}

async function loadBatchAddresses(csvPath: string): Promise<string[]> {
  const content = await readFile(csvPath, "utf-8");
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map((line) => {
      const [firstCell] = line.split(",");
      return firstCell.trim();
    })
    .filter((value) => value.toLowerCase() !== "address");
}

async function isMerchantFrozen(config: SorobanConfig, server: MultiEndpointServer, address: string): Promise<boolean> {
  return readContractValue<boolean>(
    config,
    server,
    "is_merchant_frozen",
    [addressToScVal(address)],
    (value) => (value ? Boolean(value.b()) : false),
  );
}

async function isMerchantWhitelisted(config: SorobanConfig, server: MultiEndpointServer, address: string): Promise<boolean> {
  return readContractValue<boolean>(
    config,
    server,
    "is_merchant_whitelisted",
    [addressToScVal(address)],
    (value) => (value ? Boolean(value.b()) : false),
  );
}

async function notifyWebhook(
  address: string,
  txHash: string | null,
  status: MerchantOutcome["status"],
): Promise<void> {
  const url = process.env.MERCHANT_ONBOARD_WEBHOOK_URL;
  if (!url) {
    return;
  }

  const response = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      address,
      tx_hash: txHash,
      status,
      onboarded_at: new Date().toISOString(),
    }),
  });

  if (!response.ok) {
    throw new Error(`Webhook returned HTTP ${response.status}`);
  }
}

async function logMerchant(
  address: string,
  txHash: string | null,
): Promise<void> {
  await appendJsonLine(merchantLogPath(), {
    address,
    onboarded_at: new Date().toISOString(),
    tx_hash: txHash,
  });
}

/**
 * Build the exact contract-call arguments for `whitelist_batch_add`.
 *
 * Contract interface (`contract/src/lib.rs`):
 *   `whitelist_batch_add(merchants: Vec<Address>) -> u32`
 * takes a single `Vec<Address>` param, so the call arity is exactly one
 * ScVal (a vec of addresses). Used by `--dry-run` reporting and tests to
 * pin the arity against the compiled interface.
 */
export function buildWhitelistBatchArgs(address: string) {
  return [vecAddressToScVal([address])];
}

export async function onboardMerchant(
  config: SorobanConfig,
  server: MultiEndpointServer,
  address: string,
  options: OnboardOptions = {},
): Promise<MerchantOutcome> {
  if (!isValidStellarAddress(address)) {
    return {
      address,
      status: "invalid",
      txHash: null,
      message: "Invalid Stellar address; skipped.",
    };
  }

  const frozen = await isMerchantFrozen(config, server, address);
  if (frozen) {
    return {
      address,
      status: "frozen",
      txHash: null,
      message: "Merchant is frozen; onboarding blocked.",
    };
  }

  const alreadyWhitelisted = await isMerchantWhitelisted(config, server, address);
  if (alreadyWhitelisted) {
    await logMerchant(address, null);
    await notifyWebhook(address, null, "already_whitelisted");
    return {
      address,
      status: "already_whitelisted",
      txHash: null,
      message: "Merchant already whitelisted; no transaction sent.",
    };
  }

  const args = buildWhitelistBatchArgs(address);

  if (options.dryRun) {
    await simulateRead(config, server, "whitelist_batch_add", args);
    return {
      address,
      status: "onboarded",
      txHash: null,
      message:
        "Dry-run: merchant would be whitelisted via whitelist_batch_add([address]) (1 arg).",
    };
  }

  const tx = await invokeContract(config, server, "whitelist_batch_add", args);
  const verified = await isMerchantWhitelisted(config, server, address);
  if (!verified) {
    throw new Error(`Whitelist verification failed after tx ${tx.hash}`);
  }

  await logMerchant(address, tx.hash);
  await notifyWebhook(address, tx.hash, "onboarded");

  return {
    address,
    status: "onboarded",
    txHash: tx.hash,
    message: `Merchant whitelisted successfully in tx ${tx.hash}.`,
  };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv);
  const addresses = args.batchFile
    ? await loadBatchAddresses(args.batchFile)
    : [args.address as string];

  const rawManifest = await readJsonFile(projectPath("deployments", "manifest.json"), null);
  if (!rawManifest) {
    throw new Error("Missing deployment manifest at deployments/manifest.json");
  }

  const manifestResult = ManifestSchema.safeParse(rawManifest);
  if (!manifestResult.success) {
    throw new Error(`Deployment manifest is invalid: ${manifestResult.error.issues[0].message}`);
  }
  const manifest = manifestResult.data;

  const finalContractId = args.contractId ?? manifest.contractId;
  const finalRpcUrl = args.rpcUrl ?? manifest.rpcUrl;

  if (!finalContractId || finalContractId.trim() === "") {
    throw new Error("Resolved contractId is empty. Please provide a valid --contractId or ensure it exists in deployments/manifest.json");
  }
  if (!finalRpcUrl || finalRpcUrl.trim() === "") {
    throw new Error("Resolved rpcUrl is empty. Please provide a valid --rpcUrl or ensure it exists in deployments/manifest.json");
  }

  const config = loadSorobanConfig({
    contractId: finalContractId,
    rpcUrl: finalRpcUrl,
    networkPassphrase: manifest.networkPassphrase,
  });
  const server = createServer(config);

  const outcomes: MerchantOutcome[] = [];
  let hadExecutionError = false;

  if (args.dryRun) {
    console.log(
      "Dry-run: reporting exact whitelist_batch_add operations without submitting.",
    );
  }

  for (const address of addresses) {
    try {
      const outcome = await onboardMerchant(config, server, address, {
        dryRun: args.dryRun,
      });
      outcomes.push(outcome);
      console.log(`${address}: ${outcome.message}`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      hadExecutionError = true;
      console.error(`${address}: ${message}`);
    }
  }

  const failures = outcomes.filter(
    (outcome) => outcome.status === "invalid" || outcome.status === "frozen",
  );
  if (failures.length > 0) {
    console.error(
      `Completed with ${failures.length} blocked or invalid merchant(s).`,
    );
  }
  if (hadExecutionError) {
    process.exitCode = 1;
  }
}

const isEntry = process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url);

if (isEntry) {
  main().catch((error) => {
    console.error("onboard-merchant failed:", error instanceof Error ? error.message : error);
    process.exit(1);
  });
}
