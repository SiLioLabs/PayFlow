import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import path from 'node:path';
import { checkNodeVersion } from '../doctor';

const execFileAsync = promisify(execFile);

const ROOT = path.resolve(__dirname, '..', '..');
const DOCTOR_SCRIPT = path.join(ROOT, 'scripts', 'doctor.ts');

const SECRET_VALUES = [
  'super-secret-keeper-private-key-0xdeadbeef',
  'rpc-api-key-9f8e7d6c5b4a',
  'keeper-hmac-secret-abc123xyz',
];

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function runDoctor(env: Record<string, string>): Promise<RunResult> {
  try {
    const { stdout, stderr } = await execFileAsync(
      process.platform === 'win32' ? 'npx.cmd' : 'npx',
      ['tsx', DOCTOR_SCRIPT],
      {
        cwd: ROOT,
        env: {
          ...process.env,
          ...env,
        },
        timeout: 60_000,
      },
    );
    return { code: 0, stdout, stderr };
  } catch (err: any) {
    return {
      code: typeof err.code === 'number' ? err.code : 1,
      stdout: err.stdout ?? '',
      stderr: err.stderr ?? '',
    };
  }
}

describe('doctor command', () => {
  it('requires Node.js 22.13.0 for flagless node:sqlite', () => {
    expect(checkNodeVersion('v22.12.0').status).toBe('fail');
    expect(checkNodeVersion('v22.13.0').status).toBe('pass');
    expect(checkNodeVersion('v23.0.0').status).toBe('pass');
  });

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('never prints secret values from the environment in output or failure messages', async () => {
    const result = await runDoctor({
      // Intentionally invalid values so checks fail and remediation hints are rendered.
      KEEPER_PRIVATE_KEY: SECRET_VALUES[0],
      RPC_URL: `https://mainnet.example.com/${SECRET_VALUES[1]}`,
      KEEPER_HMAC_SECRET: SECRET_VALUES[2],
      CONTRACT_ADDRESS: 'not-a-valid-address',
      NETWORK: 'invalid-network',
    });

    const combined = `${result.stdout}\n${result.stderr}`;

    for (const secret of SECRET_VALUES) {
      expect(combined).not.toContain(secret);
    }

    // Also ensure the raw private key hex portion is not leaked.
    expect(combined).not.toContain('deadbeef');
    expect(combined).not.toContain('9f8e7d6c5b4a');
    expect(combined).not.toContain('abc123xyz');
  });

  it('exits non-zero when any check fails', async () => {
    const result = await runDoctor({
      KEEPER_PRIVATE_KEY: SECRET_VALUES[0],
      RPC_URL: 'http://127.0.0.1:1', // unreachable
      CONTRACT_ADDRESS: 'not-a-valid-address',
      NETWORK: 'invalid-network',
    });

    expect(result.code).not.toBe(0);
  });

  it('renders a pass/fail table with remediation hints on failure', async () => {
    const result = await runDoctor({
      KEEPER_PRIVATE_KEY: SECRET_VALUES[0],
      RPC_URL: 'http://127.0.0.1:1',
      CONTRACT_ADDRESS: 'not-a-valid-address',
      NETWORK: 'invalid-network',
    });

    const combined = `${result.stdout}\n${result.stderr}`;

    // Table should include the core check names.
    expect(combined.toLowerCase()).toMatch(/config/);
    expect(combined.toLowerCase()).toMatch(/rpc/);
    expect(combined.toLowerCase()).toMatch(/balance/);
    expect(combined.toLowerCase()).toMatch(/contract/);
    expect(combined.toLowerCase()).toMatch(/node/);

    // Failure output should include remediation guidance.
    expect(combined.toLowerCase()).toMatch(/fix|hint|remediat|set |check /);
  });
});