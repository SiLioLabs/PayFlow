import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdtempSync,
  mkdirSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  isAllowlistedPath,
  isSensitivePath,
  scanStagedChanges,
  scanText,
} from '../secret-scan.mjs';

const tempDirectories = [];
const projectRoot = path.resolve(import.meta.dirname, '../..');

function makeTempDirectory() {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'payflow-secret-scan-'));
  tempDirectories.push(directory);
  return directory;
}

function initRepo(directory) {
  execFileSync('git', ['init', '--quiet'], { cwd: directory });
}

afterEach(() => {
  for (const directory of tempDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('secret scanner', () => {
  it('detects Stellar seeds and configured API keys without returning secret values', () => {
    const findings = scanText(
      [
        `seed=S${'A'.repeat(55)}`,
        `api_key="${'a'.repeat(24)}"`,
        `placeholder=S${'X'.repeat(55)}`,
      ].join('\n'),
      'credentials.txt',
    );

    expect(findings).toEqual([
      { file: 'credentials.txt', line: 1, rule: 'stellar-secret-key' },
      { file: 'credentials.txt', line: 2, rule: 'generic-api-key' },
    ]);
    expect(JSON.stringify(findings)).not.toContain('A'.repeat(55));
  });

  it('blocks dotenv and testnet account files but allows examples', () => {
    expect(isSensitivePath('.env')).toBe(true);
    expect(isSensitivePath('config/.env.production')).toBe(true);
    expect(isSensitivePath('scripts/data/testnet-accounts.json')).toBe(true);
    expect(isSensitivePath('scripts/data/testnet-accounts.local.json')).toBe(true);
    expect(isAllowlistedPath('.env.example')).toBe(true);
    expect(isAllowlistedPath('scripts/data/testnet-accounts.example.json')).toBe(true);
    expect(isAllowlistedPath('docs/security.md')).toBe(true);
  });

  it('blocks staged sensitive files while skipping allowlisted example files', () => {
    const repo = makeTempDirectory();
    initRepo(repo);
    for (const file of [
      '.env.local',
      '.env.example',
      'scripts/data/testnet-accounts.json',
      'scripts/data/testnet-accounts.example.json',
    ]) {
      const absolutePath = path.join(repo, file);
      mkdirSync(path.dirname(absolutePath), { recursive: true });
      const content = file.includes('.example')
        ? `S${'E'.repeat(55)}`
        : 'placeholder content';
      writeFileSync(absolutePath, content);
    }
    execFileSync(
      'git',
      [
        'add',
        '.env.local',
        '.env.example',
        'scripts/data/testnet-accounts.json',
        'scripts/data/testnet-accounts.example.json',
      ],
      { cwd: repo },
    );

    expect(scanStagedChanges(repo)).toEqual([
      { file: '.env.local', rule: 'sensitive-file' },
      { file: 'scripts/data/testnet-accounts.json', rule: 'sensitive-file' },
    ]);
  });

  it('scans staged blobs and does not report untracked files', () => {
    const repo = makeTempDirectory();
    initRepo(repo);
    const stagedFile = path.join(repo, 'credentials.json');
    writeFileSync(stagedFile, `{"seed":"S${'B'.repeat(55)}"}`);
    writeFileSync(path.join(repo, 'unstaged.txt'), `S${'C'.repeat(55)}`);
    execFileSync('git', ['add', 'credentials.json'], { cwd: repo });

    expect(scanStagedChanges(repo)).toEqual([
      { file: 'credentials.json', line: 1, rule: 'stellar-secret-key' },
    ]);
  });

  it('blocks the pre-commit when gitleaks is unavailable and a staged seed is present', () => {
    const repo = makeTempDirectory();
    const binaryDirectory = path.join(repo, 'bin');
    initRepo(repo);
    mkdirSync(binaryDirectory);
    mkdirSync(path.join(repo, '.husky'));
    mkdirSync(path.join(repo, 'scripts'));
    cpSync(
      path.join(projectRoot, '.husky', 'pre-commit-secret-scan'),
      path.join(repo, '.husky', 'pre-commit-secret-scan'),
    );
    cpSync(
      path.join(projectRoot, 'scripts', 'secret-scan.mjs'),
      path.join(repo, 'scripts', 'secret-scan.mjs'),
    );
    symlinkSync(process.execPath, path.join(binaryDirectory, 'node'));
    const gitPath = execFileSync('which', ['git'], { encoding: 'utf8' }).trim();
    symlinkSync(gitPath, path.join(binaryDirectory, 'git'));

    const stagedFile = path.join(repo, 'credentials.json');
    const fakeSeed = `S${'D'.repeat(55)}`;
    writeFileSync(stagedFile, `{"seed":"${fakeSeed}"}`);
    execFileSync('git', ['add', 'credentials.json'], { cwd: repo });

    const result = spawnSync(
      '/bin/sh',
      [path.join(repo, '.husky', 'pre-commit-secret-scan')],
      {
        cwd: repo,
        encoding: 'utf8',
        env: { ...process.env, PATH: binaryDirectory },
      },
    );
    const output = `${result.stdout}${result.stderr}`;

    expect(result.status).toBe(1);
    expect(output).toContain('built-in Node scanner');
    expect(output).toContain('Commit blocked');
    expect(output).not.toContain(fakeSeed);
  });
});
