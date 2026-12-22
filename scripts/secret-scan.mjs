#!/usr/bin/env node

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const STELLAR_SECRET_KEY = /S[A-Z0-9]{55}/g;
const GENERIC_API_KEY =
  /(?:api[_-]?key|apikey|access[_-]?key)\s*[:=]\s*['"][A-Za-z0-9]{20,}['"]/gi;
const ALLOWLISTED_PATH = /(?:\.example\.json|\.env\.example|\.md|\.sample|\.template)$/;
const SECRET_PLACEHOLDER = /^S[X]{55}$/;
const TEXT_PLACEHOLDERS = [/YOUR_.*_HERE/, /<.*>/, /\.{3}/];
const MAX_FILE_SIZE = 50 * 1024 * 1024;

export function isAllowlistedPath(file) {
  return ALLOWLISTED_PATH.test(file);
}

export function isSensitivePath(file) {
  const basename = path.posix.basename(file);
  return (
    basename === '.env' ||
    basename.startsWith('.env.') ||
    /^testnet-accounts(?:\..*)?\.json$/.test(basename)
  );
}

function isPlaceholder(value) {
  return (
    SECRET_PLACEHOLDER.test(value) ||
    TEXT_PLACEHOLDERS.some((pattern) => pattern.test(value))
  );
}

export function scanText(content, file) {
  const findings = [];
  const rules = [
    ['stellar-secret-key', STELLAR_SECRET_KEY],
    ['generic-api-key', GENERIC_API_KEY],
  ];

  for (const [lineIndex, line] of content.split(/\r?\n/).entries()) {
    for (const [rule, pattern] of rules) {
      pattern.lastIndex = 0;
      for (const match of line.matchAll(pattern)) {
        if (!isPlaceholder(match[0])) {
          findings.push({
            file,
            line: lineIndex + 1,
            rule,
          });
        }
      }
    }
  }

  return findings;
}

export function scanStagedChanges(cwd = process.cwd()) {
  const stagedPaths = execFileSync(
    'git',
    ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z'],
    { cwd, encoding: 'utf8' },
  )
    .split('\0')
    .filter(Boolean);
  const findings = [];

  for (const file of stagedPaths) {
    if (isAllowlistedPath(file)) {
      continue;
    }

    if (isSensitivePath(file)) {
      findings.push({ file, rule: 'sensitive-file' });
      continue;
    }

    const content = execFileSync('git', ['show', `:${file}`], {
      cwd,
      encoding: 'utf8',
      maxBuffer: MAX_FILE_SIZE,
    });
    findings.push(...scanText(content, file));
  }

  return findings;
}

function main() {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: npm run secrets:scan');
    console.log('Scans staged files for configured secrets and sensitive file names.');
    return;
  }
  if (args.length > 0) {
    console.error('Unexpected arguments. Use --help for usage.');
    process.exitCode = 2;
    return;
  }

  let findings;
  try {
    findings = scanStagedChanges();
  } catch (error) {
    console.error(`Secret scan failed: ${error.message}`);
    process.exitCode = 1;
    return;
  }

  if (findings.length === 0) {
    console.log('No secrets detected in staged changes.');
    return;
  }

  for (const finding of findings) {
    const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
    console.error(`${location}: potential ${finding.rule} detected (value redacted).`);
  }
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
