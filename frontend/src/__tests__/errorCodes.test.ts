import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACT_ERRORS, contractErrorMessage, friendlyError } from '../utils/errors';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Resolve the repo docs file relative to this test file so it works regardless of cwd.
// frontend/src/__tests__/errorCodes.test.ts -> repo root is three levels up.
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const ERROR_CODES_DOC = path.join(REPO_ROOT, 'docs', 'ERROR-CODES.md');

/**
 * Extract every documented numeric error code from docs/ERROR-CODES.md.
 *
 * Sources:
 *  - Quick-reference table rows: `| 51 | ... |`
 *  - Detail headings: `### 51 — ...`
 */
function extractDocumentedCodes(markdown: string): number[] {
  const codes = new Set<number>();

  // Quick-reference table rows: lines starting with `| <number> |`
  const tableRowRe = /^\|\s*(\d+)\s*\|/gm;
  let match: RegExpExecArray | null;
  while ((match = tableRowRe.exec(markdown)) !== null) {
    codes.add(Number(match[1]));
  }

  // Detail headings: `### 51 — ...` (also tolerate `### 51 - ...` or `### 51:`)
  const headingRe = /^###\s+(\d+)\s*(?:—|-|:)/gm;
  while ((match = headingRe.exec(markdown)) !== null) {
    codes.add(Number(match[1]));
  }

  return Array.from(codes).sort((a, b) => a - b);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

describe('contract error code conformance', () => {
  const markdown = fs.readFileSync(ERROR_CODES_DOC, 'utf8');
  const documentedCodes = extractDocumentedCodes(markdown);

  it('parses at least one documented error code from docs/ERROR-CODES.md', () => {
    expect(documentedCodes.length).toBeGreaterThan(0);
  });

  it('maps every documented error code to a user-facing message', () => {
    const failures: string[] = [];

    for (const code of documentedCodes) {
      const canonicalKey = `error(contract, #${code})`;

      // 1. Must resolve through CONTRACT_ERRORS to a non-empty message.
      const mapped = CONTRACT_ERRORS[canonicalKey];
      const message = contractErrorMessage(code);
      const hasMessage = isNonEmptyString(mapped) && isNonEmptyString(message);

      // 2. friendlyError must reach the same message from the Soroban wire form.
      const friendly = friendlyError(canonicalKey);
      const hasFriendly = isNonEmptyString(friendly) && friendly === message;

      if (!hasMessage || !hasFriendly) {
        const missing: string[] = [];
        if (!hasMessage) missing.push('user-facing message (CONTRACT_ERRORS / contractErrorMessage)');
        if (!hasFriendly) missing.push('friendlyError output');
        failures.push(`code ${code}: missing ${missing.join(', ')}`);
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Unmapped contract error codes found in docs/ERROR-CODES.md:\n  - ${failures.join('\n  - ')}`,
      );
    }
  });

  it('covers codes 51–73', () => {
    const missing: number[] = [];
    for (let code = 51; code <= 73; code++) {
      const message = contractErrorMessage(code);
      const hasMessage = isNonEmptyString(message);
      const friendly = friendlyError(`error(contract, #${code})`);
      const hasFriendly = isNonEmptyString(friendly) && friendly === message;
      if (!hasMessage || !hasFriendly) {
        missing.push(code);
      }
    }

    if (missing.length > 0) {
      throw new Error(
        `Contract error codes 51–73 are not fully mapped: ${missing.join(', ')}`,
      );
    }
  });
});
