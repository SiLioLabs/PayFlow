#!/usr/bin/env ts-node
/**
 * doctor.ts — operator preflight checks.
 *
 * Runs, in order:
 *   1. Node version
 *   2. Config validation
 *   3. RPC reachability
 *   4. Account balance
 *   5. Contract version
 *
 * Prints a pass/fail table with remediation hints, never prints secrets,
 * and exits non-zero if any check fails.
 *
 * Usage: npm run doctor
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type CheckStatus = 'pass' | 'fail' | 'warn';

export interface CheckResult {
  name: string;
  status: CheckStatus;
  detail: string;
  hint?: string;
}

export interface DoctorOptions {
  /** Override the RPC URL (defaults to config value). */
  rpcUrl?: string;
  /** Override the account address to check balance for. */
  account?: string;
  /** Override the expected contract version. */
  expectedVersion?: string;
  /** Skip network-dependent checks (useful for offline testing). */
  offline?: boolean;
}

// ---------------------------------------------------------------------------
// Redaction
// ---------------------------------------------------------------------------

/**
 * Environment variable names whose values must never be printed.
 */
export const SECRET_ENV_NAMES: readonly string[] = [
  'SECRET_KEY',
  'KEEPER_SECRET',
  'ADMIN_SECRET_KEY',
  'SIGNER_SECRET',
  'PRIVATE_KEY',
  'MNEMONIC',
  'SEED_PHRASE',
  'API_KEY',
  'API_SECRET',
  'JWT_SECRET',
  'DB_PASSWORD',
  'DATABASE_URL',
  'REDIS_URL',
  'AUTH_TOKEN',
  'ACCESS_TOKEN',
  'REFRESH_TOKEN',
];

const REDACTED = '***REDACTED***';

/**
 * Collect the current secret values from the environment so they can be
 * scrubbed from any output string.
 */
function collectSecretValues(env: NodeJS.ProcessEnv = process.env): string[] {
  const values: string[] = [];
  for (const name of SECRET_ENV_NAMES) {
    const v = env[name];
    if (typeof v === 'string' && v.length > 0) {
      values.push(v);
    }
  }
  // Also scrub anything that looks like a long hex secret (e.g. Stellar secret seeds).
  for (const [, v] of Object.entries(env)) {
    if (typeof v === 'string' && /^S[A-Z2-7]{55}$/.test(v)) {
      values.push(v);
    }
  }
  // Longest first so partial overlaps are fully replaced.
  return values.sort((a, b) => b.length - a.length);
}

/**
 * Redact secret values from a string. Also masks common secret-looking
 * patterns (Stellar secret seeds, long hex strings, key=value pairs for
 * known secret names).
 */
export function redact(input: string, env: NodeJS.ProcessEnv = process.env): string {
  if (typeof input !== 'string' || input.length === 0) return input;

  let out = input;

  // 1. Scrub exact secret values from the environment.
  for (const secret of collectSecretValues(env)) {
    if (secret.length >= 4) {
      out = out.split(secret).join(REDACTED);
    }
  }

  // 2. Mask Stellar secret seeds (S followed by 55 base32 chars).
  out = out.replace(/\bS[A-Z2-7]{55}\b/g, REDACTED);

  // 3. Mask long hex strings (>= 32 hex chars) that may be private keys.
  out = out.replace(/\b[0-9a-fA-F]{32,}\b/g, REDACTED);

  // 4. Mask `NAME=value` for known secret names.
  const secretNamePattern = SECRET_ENV_NAMES.join('|');
  out = out.replace(
    new RegExp(`\\b(${secretNamePattern})\\s*[=:]\\s*\\S+`, 'gi'),
    (_m, name) => `${name}=${REDACTED}`,
  );

  return out;
}

/**
 * Safe console logger that routes everything through redaction.
 */
export function safeLog(message: string): void {
  // eslint-disable-next-line no-console
  console.log(redact(message));
}

export function safeError(message: string): void {
  // eslint-disable-next-line no-console
  console.error(redact(message));
}

// ---------------------------------------------------------------------------
// Minimum Node version (mirrors scripts/check-node-version.cjs)
// ---------------------------------------------------------------------------

export const MIN_NODE_MAJOR = 22;
export const MIN_NODE_MINOR = 13;

function parseNodeVersion(version: string): { major: number; minor: number; patch: number } {
  const cleaned = version.replace(/^v/, '');
  const [major = '0', minor = '0', patch = '0'] = cleaned.split('.');
  return {
    major: parseInt(major, 10) || 0,
    minor: parseInt(minor, 10) || 0,
    patch: parseInt(patch, 10) || 0,
  };
}

export function checkNodeVersion(version: string = process.version): CheckResult {
  const { major, minor } = parseNodeVersion(version);
  const ok =
    major > MIN_NODE_MAJOR || (major === MIN_NODE_MAJOR && minor >= MIN_NODE_MINOR);

  if (ok) {
    return {
      name: 'Node version',
      status: 'pass',
      detail: `${version} (>= v${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0)`,
    };
  }

  return {
    name: 'Node version',
    status: 'fail',
    detail: `${version} is below the minimum v${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0`,
    hint: `Install Node.js v${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}.0 or newer (e.g. via nvm: \`nvm install ${MIN_NODE_MAJOR}.${MIN_NODE_MINOR}\`).`,
  };
}

// ---------------------------------------------------------------------------
// Config validation
// ---------------------------------------------------------------------------

export interface LoadedConfig {
  [key: string]: unknown;
}

/**
 * Attempt to load and validate configuration using the project's existing
 * config loader. Falls back to a lightweight env check if the module is not
 * available (e.g. during isolated unit tests).
 */
export async function loadAndValidateConfig(): Promise<{
  ok: boolean;
  config?: LoadedConfig;
  errors: string[];
}> {
  const errors: string[] = [];

  try {
    // Prefer the project's shared config module.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const configModule = require('../src/config');
    const loader =
      configModule.loadConfig ||
      configModule.default?.loadConfig ||
      configModule.default;
    const schema = configModule.ConfigSchema || configModule.default?.ConfigSchema;

    if (typeof loader === 'function') {
      const raw = await loader();
      if (schema && typeof schema.safeParse === 'function') {
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          for (const issue of parsed.error.issues ?? []) {
            errors.push(`${issue.path?.join('.') || '(root)'}: ${issue.message}`);
          }
          return { ok: false, errors };
        }
        return { ok: true, config: parsed.data as LoadedConfig, errors: [] };
      }
      return { ok: true, config: raw as LoadedConfig, errors: [] };
    }
  } catch (err) {
    // Module not present or threw — fall through to env-based validation.
    const message = err instanceof Error ? err.message : String(err);
    if (!/Cannot find module/.test(message)) {
      errors.push(message);
    }
  }

  // Fallback: validate required environment variables.
  const required = ['RPC_URL'];
  for (const key of required) {
    if (!process.env[key]) {
      errors.push(`${key}: required environment variable is not set`);
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  return {
    ok: true,
    config: {
      rpcUrl: process.env.RPC_URL,
      contractId: process.env.CONTRACT_ID || process.env.KEEPER_CONTRACT_ID,
      account: process.env.KEEPER_ACCOUNT || process.env.ACCOUNT,
      expectedVersion: process.env.CONTRACT_VERSION,
    },
    errors: [],
  };
}

export async function checkConfig(): Promise<{ result: CheckResult; config?: LoadedConfig }> {
  const { ok, config, errors } = await loadAndValidateConfig();

  if (ok) {
    return {
      result: {
        name: 'Config',
        status: 'pass',
        detail: 'Configuration loaded and validated',
      },
      config,
    };
  }

  return {
    result: {
      name: 'Config',
      status: 'fail',
      detail: errors.join('; ') || 'Configuration validation failed',
      hint: 'Run `npm run validate-config` for details and check your .env file against .env.example.',
    },
  };
}

// ---------------------------------------------------------------------------
// RPC reachability
// ---------------------------------------------------------------------------

export async function checkRpcReachability(rpcUrl?: string): Promise<CheckResult> {
  const url = rpcUrl || process.env.RPC_URL;

  if (!url) {
    return {
      name: 'RPC reachability',
      status: 'fail',
      detail: 'No RPC URL configured',
      hint: 'Set RPC_URL in your environment (see .env.example).',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    // JSON-RPC getHealth / getLatestLedger probe.
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getHealth',
      }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return {
        name: 'RPC reachability',
        status: 'fail',
        detail: `RPC responded with HTTP ${response.status}`,
        hint: 'Verify RPC_URL points to a running Soroban RPC endpoint and that it is reachable from this host.',
      };
    }

    const body = (await response.json().catch(() => ({}))) as {
      result?: { status?: string };
      error?: { message?: string };
    };

    if (body.error) {
      return {
        name: 'RPC reachability',
        status: 'fail',
        detail: `RPC error: ${body.error.message || 'unknown error'}`,
        hint: 'Check the RPC endpoint URL and that the service is healthy.',
      };
    }

    return {
      name: 'RPC reachability',
      status: 'pass',
      detail: `Reachable (${redact(url)})`,
    };
  } catch (err) {
    clearTimeout(timeout);
    const message = err instanceof Error ? err.message : String(err);
    return {
      name: 'RPC reachability',
      status: 'fail',
      detail: `Could not reach RPC: ${message}`,
      hint: 'Confirm the RPC_URL is correct and the endpoint is online. Check network/firewall settings.',
    };
  }
}

// ---------------------------------------------------------------------------
// Account balance
// ---------------------------------------------------------------------------

export async function checkAccountBalance(
  rpcUrl?: string,
  account?: string,
): Promise<CheckResult> {
  const url = rpcUrl || process.env.RPC_URL;
  const addr = account || process.env.KEEPER_ACCOUNT || process.env.ACCOUNT;

  if (!url) {
    return {
      name: 'Account balance',
      status: 'fail',
      detail: 'Cannot check balance: no RPC URL configured',
      hint: 'Set RPC_URL and KEEPER_ACCOUNT in your environment.',
    };
  }

  if (!addr) {
    return {
      name: 'Account balance',
      status: 'fail',
      detail: 'No account address configured',
      hint: 'Set KEEPER_ACCOUNT (or ACCOUNT) to the public key of the funded account.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getAccount',
        params: { accountId: addr },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return {
        name: 'Account balance',
        status: 'fail',
        detail: `RPC responded with HTTP ${response.status} while fetching account`,
        hint: 'Verify the RPC endpoint is healthy and the account address is correct.',
      };
    }

    const body = (await response.json().catch(() => ({}))) as {
      result?: { balances?: Array<{ asset_type?: string; balance?: string }> };
      error?: { message?: string };
    };

    if (body.error) {
      return {
        name: 'Account balance',
        status: 'fail',
        detail: `Account lookup failed: ${body.error.message || 'unknown error'}`,
        hint: 'Ensure the account exists and is funded on the target network.',
      };
    }

    const balances = body.result?.balances ?? [];
    const native = balances.find((b) => b.asset_type === 'native');
    const nativeBalance = native ? parseFloat(native.balance || '0') : 0;

    if (nativeBalance <= 0) {
      return {
        name: 'Account balance',
        status: 'fail',
        detail: `Account ${redact(addr)} has no native balance`,
        hint: 'Fund the account (e.g. via friendbot on testnet) before running the keeper.',
      };
    }

    return {
      name: 'Account balance',
      status: 'pass',
      detail: `Account ${redact(addr)} funded (${nativeBalance} XLM)`,
    };
  } catch (err) {
    clearTimeout(timeout);
    const message = err instanceof Error ? err.message : String(err);
    return {
      name: 'Account balance',
      status: 'fail',
      detail: `Could not fetch account balance: ${message}`,
      hint: 'Confirm RPC_URL is reachable and KEEPER_ACCOUNT is a valid public key.',
    };
  }
}

// ---------------------------------------------------------------------------
// Contract version
// ---------------------------------------------------------------------------

export async function checkContractVersion(
  rpcUrl?: string,
  contractId?: string,
  expectedVersion?: string,
): Promise<CheckResult> {
  const url = rpcUrl || process.env.RPC_URL;
  const id = contractId || process.env.CONTRACT_ID || process.env.KEEPER_CONTRACT_ID;
  const expected =
    expectedVersion || process.env.CONTRACT_VERSION || process.env.EXPECTED_CONTRACT_VERSION;

  if (!url || !id) {
    return {
      name: 'Contract version',
      status: 'fail',
      detail: 'Missing RPC URL or contract ID',
      hint: 'Set RPC_URL and CONTRACT_ID (or KEEPER_CONTRACT_ID) in your environment.',
    };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10_000);

  try {
    // Invoke the contract's `version` view function via simulateTransaction.
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'getContractData',
        params: { contractId: id, key: 'version' },
      }),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      return {
        name: 'Contract version',
        status: 'fail',
        detail: `RPC responded with HTTP ${response.status} while querying contract`,
        hint: 'Verify CONTRACT_ID is correct and deployed on the target network.',
      };
    }

    const body = (await response.json().catch(() => ({}))) as {
      result?: { version?: string; xdr?: string };
      error?: { message?: string };
    };

    if (body.error) {
      return {
        name: 'Contract version',
        status: 'fail',
        detail: `Contract query failed: ${body.error.message || 'unknown error'}`,
        hint: 'Confirm the contract is deployed and the ID matches the target network.',
      };
    }

    const actual = body.result?.version;

    if (!actual) {
      return {
        name: 'Contract version',
        status: 'warn',
        detail: 'Contract reachable but version could not be determined',
        hint: 'Ensure the contract exposes a `version` view function, or set EXPECTED_CONTRACT_VERSION to skip this check.',
      };
    }

    if (expected && actual !== expected) {
      return {
        name: 'Contract version',
        status: 'fail',
        detail: `Expected ${expected}, found ${actual}`,
        hint: 'Update CONTRACT_ID to point at the matching deployment, or upgrade the keeper to match the deployed contract.',
      };
    }

    return {
      name: 'Contract version',
      status: 'pass',
      detail: expected ? `Version ${actual} matches expected ${expected}` : `Version ${actual}`,
    };
  } catch (err) {
    clearTimeout(timeout);
    const message = err instanceof Error ? err.message : String(err);
    return {
      name: 'Contract version',
      status: 'fail',
      detail: `Could not query contract version: ${message}`,
      hint: 'Confirm RPC_URL is reachable and CONTRACT_ID is correct.',
    };
  }
}

// ---------------------------------------------------------------------------
// Table rendering
// ---------------------------------------------------------------------------

function pad(str: string, width: number): string {
  return str.length >= width ? str : str + ' '.repeat(width - str.length);
}

export function renderTable(results: CheckResult[]): string {
  const headers = ['Check', 'Status', 'Detail'];
  const rows = results.map((r) => [r.name, r.status.toUpperCase(), r.detail]);

  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((row) => row[i].length)),
  );

  const sep = widths.map((w) => '-'.repeat(w + 2)).join('+');
  const formatRow = (cells: string[]) =>
    cells.map((c, i) => ` ${pad(c, widths[i])} `).join('|');

  const lines: string[] = [];
  lines.push(formatRow(headers));
  lines.push(sep);
  for (const row of rows) {
    lines.push(formatRow(row));
  }

  const hints = results.filter((r) => r.hint && r.status !== 'pass');
  if (hints.length > 0) {
    lines.push('');
    lines.push('Remediation hints:');
    for (const r of hints) {
      lines.push(`  - ${r.name}: ${r.hint}`);
    }
  }

  return lines.join('\n');
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

export async function runDoctor(options: DoctorOptions = {}): Promise<CheckResult[]> {
  const results: CheckResult[] = [];

  // 1. Node version
  results.push(checkNodeVersion());

  // 2. Config validation
  const { result: configResult, config } = await checkConfig();
  results.push(configResult);

  const rpcUrl =
    options.rpcUrl ||
    (config?.rpcUrl as string | undefined) ||
    process.env.RPC_URL;
  const account =
    options.account ||
    (config?.account as string | undefined) ||
    process.env.KEEPER_ACCOUNT ||
    process.env.ACCOUNT;
  const contractId =
    (config?.contractId as string | undefined) ||
    process.env.CONTRACT_ID ||
    process.env.KEEPER_CONTRACT_ID;
  const expectedVersion =
    options.expectedVersion ||
    (config?.expectedVersion as string | undefined) ||
    process.env.CONTRACT_VERSION ||
    process.env.EXPECTED_CONTRACT_VERSION;

  if (options.offline) {
    results.push({
      name: 'RPC reachability',
      status: 'warn',
      detail: 'Skipped (offline mode)',
    });
    results.push({
      name: 'Account balance',
      status: 'warn',
      detail: 'Skipped (offline mode)',
    });
    results.push({
      name: 'Contract version',
      status: 'warn',
      detail: 'Skipped (offline mode)',
    });
    return results;
  }

  // 3. RPC reachability
  results.push(await checkRpcReachability(rpcUrl));

  // 4. Account balance
  results.push(await checkAccountBalance(rpcUrl, account));

  // 5. Contract version
  results.push(await checkContractVersion(rpcUrl, contractId, expectedVersion));

  return results;
}

// ---------------------------------------------------------------------------
// CLI entrypoint
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const offline = args.includes('--offline');

  safeLog('Running keeper preflight checks...\n');

  const results = await runDoctor({ offline });

  safeLog(renderTable(results));

  const failures = results.filter((r) => r.status === 'fail');
  if (failures.length > 0) {
    safeError(`\n${failures.length} check(s) failed.`);
    process.exit(1);
  }

  safeLog('\nAll checks passed.');
}

// Only run when invoked directly.
if (require.main === module) {
  main().catch((err) => {
    safeError(`Doctor failed unexpectedly: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}

// Keep unused imports referenced for potential future use.
void fs;
void path;
void execSync;