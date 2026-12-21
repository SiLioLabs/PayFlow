import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { CONTRACT_ERRORS, contractErrorMessage, friendlyError } from '../utils/errors';
import { en } from '../i18n/en';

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

/**
 * Look up an i18n key in the English catalog, supporting dotted paths
 * (e.g. `errors.contract.51`).
 */
function lookupKey(catalog: Record<string, unknown>, key: string): unknown {
  const parts = key.split('.');
  let current: unknown = catalog;
  for (const part of parts) {
    if (current && typeof current === 'object' && part in (current as Record<string, unknown>)) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return undefined;
    }
  }
  return current;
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

  it('maps every documented error code to a user-facing message and i18n key', () => {
    const failures: string[] = [];

    for (const code of documentedCodes) {
      const entry = (CONTRACT_ERRORS as Record<number, unknown>)[code];

      // 1. Must resolve through CONTRACT_ERRORS to a non-empty message.
      const message = contractErrorMessage(code);
      const hasMessage = isNonEmptyString(message) && !/unknown/i.test(message);

      // 2. friendlyError must also produce a non-empty user-facing string.
      const friendly = friendlyError(code);
      const hasFriendly = isNonEmptyString(friendly);

      // 3. Must have a corresponding i18n key present in the English catalog.
      const i18nKey =
        entry && typeof entry === 'object' && 'i18nKey' in (entry as Record<string, unknown>)
          ? ((entry as Record<string, unknown>).i18nKey as string)
          : undefined;

      const hasI18nKey = isNonEmptyString(i18nKey) && isNonEmptyString(lookupKey(en, i18nKey));

      if (!hasMessage || !hasFriendly || !hasI18nKey) {
        const missing: string[] = [];
        if (!hasMessage) missing.push('user-facing message (CONTRACT_ERRORS / contractErrorMessage)');
        if (!hasFriendly) missing.push('friendlyError output');
        if (!hasI18nKey) missing.push('i18n key in frontend/src/i18n/en.ts');
        failures.push(`code ${code}: missing ${missing.join(', ')}`);
      }
    }

    if (failures.length > 0) {
      throw new Error(
        `Unmapped contract error codes found in docs/ERROR-CODES.md:\n  - ${failures.join('\n  - ')}`,
      );
    }
  });

  it('covers codes 51–61', () => {
    const missing: number[] = [];
    for (let code = 51; code <= 61; code++) {
      const message = contractErrorMessage(code);
      const entry = (CONTRACT_ERRORS as Record<number, unknown>)[code];
      const i18nKey =
        entry && typeof entry === 'object' && 'i18nKey' in (entry as Record<string, unknown>)
          ? ((entry as Record<string, unknown>).i18nKey as string)
          : undefined;
      const hasMessage = isNonEmptyString(message) && !/unknown/i.test(message);
      const hasI18nKey = isNonEmptyString(i18nKey) && isNonEmptyString(lookupKey(en, i18nKey));
      if (!hasMessage || !hasI18nKey) {
        missing.push(code);
      }
    }

    if (missing.length > 0) {
      throw new Error(
        `Contract error codes 51–61 are not fully mapped: ${missing.join(', ')}`,
      );
    }
  });
});