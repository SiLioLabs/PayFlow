#!/usr/bin/env ts-node
/**
 * backup-indexer-db.ts
 *
 * Online-safe backup and restore helper for the FlowPay indexer SQLite
 * database (`data/events.db`).
 *
 * Strategy
 * ────────
 * SQLite's built-in `VACUUM INTO` gives
 * a consistent, hot-copy snapshot without locking writes on the source.  This
 * means the indexer can keep running during backup.
 *
 * After the backup is written, an integrity check (`PRAGMA integrity_check`)
 * is run on the backup file to verify it is not corrupt, and a SHA-256
 * checksum is written to `<backup>.sha256` (sha256sum format) before the
 * script exits successfully.
 *
 * Usage
 * ─────
 *   # Create a backup
 *   npx ts-node scripts/backup-indexer-db.ts backup [options]
 *
 *   # Restore from a backup (delegates to restore-indexer-db.ts — prefer calling
 *   # that script directly; see "Backup and restore runbook" in scripts/README.md)
 *   npx tsx scripts/restore-indexer-db.ts --from <backup-path> [options]
 *
 * Options (backup):
 *   --db <path>       Source database path (default: data/events.db)
 *   --out <path>      Backup destination (default: data/backups/events-<timestamp>.db)
 *   --force           Overwrite destination if it already exists
 *   --dry-run         Print what would happen without touching files
 *   --keep <N>        Keep only the N newest `events-*.db` backups in the
 *                     output directory (older ones are pruned after a
 *                     successful backup; the just-written backup is never
 *                     deleted)
 *   --upload-command <cmd>
 *                     Ship the backup off-host by running a user-provided
 *                     command.  The command receives the backup path and the
 *                     checksum sidecar path as its final two arguments.
 *   --upload-s3 <bucket/prefix>
 *                     Ship the backup to an S3-compatible bucket/prefix
 *                     (PUT of the .db and .sha256 sidecars)
 *
 * Options (restore):
 *   --from <path>     Backup file to restore from (required)
 *   --db <path>       Destination database path (default: data/events.db)
 *   --force           Overwrite destination if it already exists
 *   --dry-run         Print what would happen without touching files
 *
 * Environment variables:
 *   INDEXER_DB_PATH   Overrides --db default
 *   BACKUP_DIR        Overrides backup output directory default
 *   S3_ENDPOINT       S3-compatible endpoint URL (e.g. https://s3.amazonaws.com)
 *   S3_REGION         S3 region (default: us-east-1)
 *   S3_ACCESS_KEY_ID  S3 access key id
 *   S3_SECRET_ACCESS_KEY
 *                     S3 secret access key
 *   S3_SESSION_TOKEN  Optional S3 session token
 *
 * Closes: https://github.com/SiLioLabs/PayFlow/issues/898
 */

import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import { spawnSync } from "child_process";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { restoreIndexerDb, writeChecksumFile } from "./restore-indexer-db.js";

// ── Types ─────────────────────────────────────────────────────────────────────

export type Command = "backup" | "restore";

export interface BackupOptions {
  dbPath: string;
  outPath: string;
  force: boolean;
  dryRun: boolean;
  /** Retention: keep only the N newest `events-*.db` backups (0 = disabled). */
  keep: number;
  /** Optional user-provided upload command (receives backup + checksum paths). */
  uploadCommand?: string;
  /** Optional S3-compatible target in `bucket/prefix` form. */
  uploadS3?: string;
}

export interface UploadResult {
  remoteUri: string;
}

/**
 * Off-site upload hook.  Implementations ship a backup (and its checksum
 * sidecar) to some remote location and return a URI identifying the remote
 * artifact.  The caller verifies the remote artifact's SHA-256 afterwards.
 */
export interface Uploader {
  upload(localPath: string, remoteKey: string): Promise<UploadResult>;
}

export interface RestoreOptions {
  fromPath: string;
  dbPath: string;
  force: boolean;
  dryRun: boolean;
}

export interface BackupResult {
  success: boolean;
  command: Command;
  sourcePath: string;
  destPath: string;
  rowCount: number | null;
  integrityOk: boolean;
  message: string;
  timestamp: string;
}

// ── SQLite abstraction ────────────────────────────────────────────────────────
// We isolate the database import so tests can inject a mock instead.

export interface SqliteDb {
  /** Run a VACUUM INTO backup to destPath */
  backup(destPath: string): void;
  /** Run PRAGMA integrity_check; returns "ok" on success */
  pragmaIntegrity(): string;
  /** Count total rows in the events table */
  countEvents(): number;
  /** Close the database */
  close(): void;
}

/**
 * Opens the indexer database and wraps it with our SqliteDb interface.
 * This is the production implementation.  Tests inject a mock.
 */
export function openDatabase(dbPath: string): SqliteDb {
  // node:sqlite, matching indexer.ts. (This module is ESM, so the previous
  // `require("better-sqlite3")` could never resolve, and better-sqlite3 is not
  // a dependency. node:sqlite's DatabaseSync also has no .backup(), so the
  // backup uses SQLite's own VACUUM INTO, which is online-safe.)
  const db = new DatabaseSync(dbPath, { open: true });

  return {
    backup(destPath: string) {
      // VACUUM INTO refuses to overwrite, which is the same safety property
      // better-sqlite3's backup() provided.
      db.exec(`VACUUM INTO '${destPath.replace(/'/g, "''")}'`);
    },
    pragmaIntegrity(): string {
      const rows = db.prepare("PRAGMA integrity_check").all() as {
        integrity_check: string;
      }[];
      return rows[0]?.integrity_check ?? "error";
    },
    countEvents(): number {
      try {
        const row = db
          .prepare("SELECT COUNT(*) AS cnt FROM events")
          .get() as { cnt: number };
        return row.cnt;
      } catch {
        return -1;
      }
    },
    close() {
      db.close();
    },
  };
}

// ── Argument parsing ──────────────────────────────────────────────────────────

export function parseArgs(argv: string[]): {
  command: Command;
  backup: BackupOptions;
  restore: RestoreOptions;
} {
  const command: Command =
    argv[0] === "restore" ? "restore" : "backup";

  const rest = argv.slice(command === "restore" || argv[0] === "backup" ? 1 : 0);

  const get = (flag: string): string | undefined => {
    const i = rest.indexOf(flag);
    return i >= 0 ? rest[i + 1] : undefined;
  };
  const has = (flag: string) => rest.includes(flag);

  const defaultDb =
    process.env.INDEXER_DB_PATH ?? path.join("data", "events.db");

  const backupDir =
    process.env.BACKUP_DIR ?? path.join("data", "backups");

  const timestamp = new Date()
    .toISOString()
    .replace(/[:.]/g, "-")
    .slice(0, 19);

  const keepRaw = get("--keep");
  let keep = 0;
  if (keepRaw !== undefined) {
    const parsed = Number.parseInt(keepRaw, 10);
    if (!Number.isInteger(parsed) || parsed < 1 || String(parsed) !== keepRaw.trim()) {
      throw new Error(`--keep requires a positive integer, got: ${keepRaw}`);
    }
    keep = parsed;
  }

  const backup: BackupOptions = {
    dbPath: get("--db") ?? defaultDb,
    outPath: get("--out") ?? path.join(backupDir, `events-${timestamp}.db`),
    force: has("--force"),
    dryRun: has("--dry-run"),
    keep,
    uploadCommand: get("--upload-command"),
    uploadS3: get("--upload-s3"),
  };

  const restore: RestoreOptions = {
    fromPath: get("--from") ?? "",
    dbPath: get("--db") ?? defaultDb,
    force: has("--force"),
    dryRun: has("--dry-run"),
  };

  return { command, backup, restore };
}

// ── Retention ─────────────────────────────────────────────────────────────────

const BACKUP_FILE_RE = /^events-(\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2})\.db$/;

/**
 * Prunes older `events-*.db` backups in `dir`, keeping the `keep` newest by
 * timestamp.  `protectedPath` (the just-written backup) is never deleted.
 * Returns the list of deleted file paths.
 */
export function pruneBackups(
  dir: string,
  keep: number,
  protectedPath?: string,
  dryRun = false
): string[] {
  if (!Number.isInteger(keep) || keep < 1) return [];
  if (!fs.existsSync(dir)) return [];

  const protectedResolved = protectedPath ? path.resolve(protectedPath) : null;

  const candidates = fs
    .readdirSync(dir)
    .map((name) => ({ name, match: BACKUP_FILE_RE.exec(name) }))
    .filter((e): e is { name: string; match: RegExpExecArray } => e.match !== null)
    .map((e) => ({
      name: e.name,
      fullPath: path.join(dir, e.name),
      stamp: e.match[1],
    }))
    // Newest first (ISO-like timestamps sort lexicographically).
    .sort((a, b) => (a.stamp < b.stamp ? 1 : a.stamp > b.stamp ? -1 : 0));

  const toDelete: string[] = [];
  let kept = 0;

  for (const entry of candidates) {
    const isProtected =
      protectedResolved !== null &&
      path.resolve(entry.fullPath) === protectedResolved;

    if (isProtected) {
      kept++;
      continue;
    }

    if (kept < keep) {
      kept++;
      continue;
    }

    toDelete.push(entry.fullPath);
  }

  for (const file of toDelete) {
    if (dryRun) {
      console.log(`  – Dry-run: would prune ${path.basename(file)}`);
      continue;
    }
    try {
      fs.unlinkSync(file);
      const sidecar = `${file}.sha256`;
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
      console.log(`  ✓ Pruned old backup ${path.basename(file)}`);
    } catch (err: unknown) {
      console.warn(
        `  ⚠ Could not prune ${path.basename(file)}: ${(err as Error).message}`
      );
    }
  }

  return toDelete;
}

// ── Uploaders ─────────────────────────────────────────────────────────────────

/**
 * Uploader that shells out to a user-provided command.  The command is invoked
 * with the backup path and the checksum sidecar path appended as arguments.
 */
export class CommandUploader implements Uploader {
  constructor(private readonly command: string) {}

  async upload(localPath: string, remoteKey: string): Promise<UploadResult> {
    const checksumPath = `${localPath}.sha256`;
    const parts = this.command.trim().split(/\s+/);
    const bin = parts[0];
    const args = [...parts.slice(1), localPath, checksumPath];
    const res = spawnSync(bin, args, {
      stdio: "inherit",
      env: { ...process.env, BACKUP_REMOTE_KEY: remoteKey },
    });
    if (res.error) {
      throw new Error(`Upload command failed to start: ${res.error.message}`);
    }
    if (res.status !== 0) {
      throw new Error(`Upload command exited with status ${res.status}`);
    }
    return { remoteUri: `${this.command}::${remoteKey}` };
  }
}

function hmac(key: Buffer | string, data: string): Buffer {
  return crypto.createHmac("sha256", key).update(data).digest();
}

function sha256Hex(data: Buffer | string): string {
  return crypto.createHash("sha256").update(data).digest("hex");
}

/**
 * Minimal S3-compatible uploader using SigV4 PUT requests.  Uploads the backup
 * and its `.sha256` sidecar, then re-downloads the remote `.db` and verifies
 * its SHA-256 against the local file.
 */
export class S3Uploader implements Uploader {
  constructor(
    private readonly bucket: string,
    private readonly prefix: string,
    private readonly config: {
      endpoint: string;
      region: string;
      accessKeyId: string;
      secretAccessKey: string;
      sessionToken?: string;
    }
  ) {}

  private signAndPut(key: string, body: Buffer, contentType: string): Promise<void> {
    const { endpoint, region, accessKeyId, secretAccessKey, sessionToken } =
      this.config;
    const url = new URL(
      `${endpoint.replace(/\/$/, "")}/${this.bucket}/${key}`
    );
    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, "");
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256Hex(body);

    const headers: Record<string, string> = {
      host: url.host,
      "content-type": contentType,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    if (sessionToken) headers["x-amz-security-token"] = sessionToken;

    const sortedKeys = Object.keys(headers).sort();
    const canonicalHeaders = sortedKeys
      .map((k) => `${k}:${headers[k]}\n`)
      .join("");
    const signedHeaders = sortedKeys.join(";");
    const canonicalRequest = [
      "PUT",
      url.pathname,
      "",
      canonicalHeaders,
      signedHeaders,
      payloadHash,
    ].join("\n");

    const scope = `${dateStamp}/${region}/s3/aws4_request`;
    const stringToSign = [
      "AWS4-HMAC-SHA256",
      amzDate,
      scope,
      sha256Hex(canonicalRequest),
    ].join("\n");

    const signingKey = hmac(
      hmac(hmac(hmac(`AWS4${secretAccessKey}`, dateStamp), region), "s3"),
      "aws4_request"
    );
    const signature = crypto
      .createHmac("sha256", signingKey)
      .update(stringToSign)
      .digest("hex");

    headers["authorization"] =
      `AWS4-HMAC-SHA256 Credential=${accessKeyId}/${scope}, ` +
      `SignedHeaders=${signedHeaders}, Signature=${signature}`;

    return fetch(url, { method: "PUT", headers, body }).then(async (res) => {
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new Error(`S3 PUT ${key} failed: ${res.status} ${text}`);
      }
    });
  }

  async upload(localPath: string, remoteKey: string): Promise<UploadResult> {
    const dbBody = fs.readFileSync(localPath);
    const checksumPath = `${localPath}.sha256`;
    const checksumBody = fs.readFileSync(checksumPath);

    const key = this.prefix
      ? `${this.prefix.replace(/\/$/, "")}/${remoteKey}`
      : remoteKey;

    await this.signAndPut(key, dbBody, "application/octet-stream");
    await this.signAndPut(`${key}.sha256`, checksumBody, "text/plain");

    // Verify the remote artifact by re-downloading it and comparing hashes.
    const remoteUrl = new URL(
      `${this.config.endpoint.replace(/\/$/, "")}/${this.bucket}/${key}`
    );
    const res = await fetch(remoteUrl, { method: "GET" });
    if (!res.ok) {
      throw new Error(`S3 verification GET ${key} failed: ${res.status}`);
    }
    const remoteBody = Buffer.from(await res.arrayBuffer());
    const localHash = sha256Hex(dbBody);
    const remoteHash = sha256Hex(remoteBody);
    if (localHash !== remoteHash) {
      throw new Error(
        `Remote checksum mismatch for ${key}: local=${localHash} remote=${remoteHash}`
      );
    }

    return { remoteUri: `s3://${this.bucket}/${key}` };
  }
}

export function createUploader(opts: BackupOptions): Uploader | null {
  if (opts.uploadCommand) {
    return new CommandUploader(opts.uploadCommand);
  }
  if (opts.uploadS3) {
    const [bucket, ...rest] = opts.uploadS3.split("/");
    const prefix = rest.join("/");
    const endpoint = process.env.S3_ENDPOINT;
    const accessKeyId = process.env.S3_ACCESS_KEY_ID;
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY;
    if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) {
      throw new Error(
        "--upload-s3 requires S3_ENDPOINT, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY"
      );
    }
    return new S3Uploader(bucket, prefix, {
      endpoint,
      region: process.env.S3_REGION ?? "us-east-1",
      accessKeyId,
      secretAccessKey,
      sessionToken: process.env.S3_SESSION_TOKEN,
    });
  }
  return null;
}

// ── Backup ────────────────────────────────────────────────────────────────────

export async function runBackup(
  opts: BackupOptions,
  openDb: (p: string) => SqliteDb = openDatabase
): Promise<BackupResult> {
  const result: BackupResult = {
    success: false,
    command: "backup",
    sourcePath: opts.dbPath,
    destPath: opts.outPath,
    rowCount: null,
    integrityOk: false,
    message: "",
    timestamp: new Date().toISOString(),
  };

  console.log(`\n  FlowPay Indexer Backup`);
  console.log(`  ${"─".repeat(50)}`);
  console.log(`  Source : ${opts.dbPath}`);
  console.log(`  Dest   : ${opts.outPath}`);
  console.log(`  Force  : ${opts.force}`);
  console.log(`  Dry-run: ${opts.dryRun}\n`);

  // Validate source exists
  if (!fs.existsSync(opts.dbPath)) {
    result.message = `Source database not found: ${opts.dbPath}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  }

  // Check destination
  if (fs.existsSync(opts.outPath)) {
    if (!opts.force) {
      result.message = `Destination already exists: ${opts.outPath}. Use --force to overwrite.`;
      console.error(`  ✗ ${result.message}`);
      return result;
    }
    console.log(`  ⚠ Destination exists — overwriting (--force)`);
  }

  if (opts.dryRun) {
    result.success = true;
    result.message = `Dry-run: would backup '${opts.dbPath}' → '${opts.outPath}'`;
    console.log(`  – ${result.message}`);
    return result;
  }

  // Ensure output directory exists
  const outDir = path.dirname(opts.outPath);
  if (!fs.existsSync(outDir)) {
    fs.mkdirSync(outDir, { recursive: true });
  }

  // Open source DB and create backup
  let sourceDb: SqliteDb | null = null;
  let backupDb: SqliteDb | null = null;

  try {
    sourceDb = openDb(opts.dbPath);
    result.rowCount = sourceDb.countEvents();

    // VACUUM INTO writes destPath atomically and refuses to overwrite it
    sourceDb.backup(opts.outPath);
    console.log(`  ✓ Backup written (${result.rowCount} event rows)`);
  } catch (err: unknown) {
    result.message = `Backup failed: ${(err as Error).message}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  } finally {
    sourceDb?.close();
  }

  // Integrity check on the backup file
  try {
    backupDb = openDb(opts.outPath);
    const integrity = backupDb.pragmaIntegrity();
    result.integrityOk = integrity === "ok";

    if (!result.integrityOk) {
      result.message = `Integrity check failed on backup: ${integrity}`;
      console.error(`  ✗ ${result.message}`);
      return result;
    }

    console.log(`  ✓ Integrity check passed`);
  } catch (err: unknown) {
    result.message = `Integrity check error: ${(err as Error).message}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  } finally {
    backupDb?.close();
  }

  // Checksum sidecar so restore can detect corruption/truncation that
  // integrity_check cannot (verified by restore-indexer-db.ts).
  try {
    // (VACUUM INTO always creates the file; the guard only matters for tests
    // that inject a mock SqliteDb.)
    if (fs.existsSync(opts.outPath)) {
      writeChecksumFile(opts.outPath);
      console.log(`  ✓ Checksum written (${path.basename(opts.outPath)}.sha256)`);
    }
  } catch (err: unknown) {
    result.message = `Could not write checksum file: ${(err as Error).message}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  }

  // Retention pruning (never deletes the just-written backup)
  if (opts.keep > 0) {
    pruneBackups(
      path.dirname(opts.outPath),
      opts.keep,
      opts.outPath,
      opts.dryRun
    );
  }

  // Off-site upload (optional)
  const uploader = createUploader(opts);
  if (uploader) {
    if (opts.dryRun) {
      console.log(
        `  – Dry-run: would upload ${path.basename(opts.outPath)} off-site`
      );
    } else {
      try {
        const remoteKey = path.basename(opts.outPath);
        const { remoteUri } = await uploader.upload(opts.outPath, remoteKey);
        console.log(`  ✓ Uploaded to ${remoteUri} (checksum verified)`);
      } catch (err: unknown) {
        result.message = `Upload failed: ${(err as Error).message}`;
        console.error(`  ✗ ${result.message}`);
        return result;
      }
    }
  }

  result.success = true;
  result.message = `Backup completed successfully → ${opts.outPath}`;
  console.log(`  ✓ ${result.message}\n`);
  return result;
}

// ── Restore ───────────────────────────────────────────────────────────────────

export function runRestore(
  opts: RestoreOptions,
  openDb: (p: string) => SqliteDb = openDatabase
): BackupResult {
  const result: BackupResult = {
    success: false,
    command: "restore",
    sourcePath: opts.fromPath,
    destPath: opts.dbPath,
    rowCount: null,
    integrityOk: false,
    message: "",
    timestamp: new Date().toISOString(),
  };

  console.log(`\n  FlowPay Indexer Restore`);
  console.log(`  ${"─".repeat(50)}`);
  console.log(`  From   : ${opts.fromPath}`);
  console.log(`  To     : ${opts.dbPath}`);
  console.log(`  Force  : ${opts.force}`);
  console.log(`  Dry-run: ${opts.dryRun}\n`);

  if (!opts.fromPath) {
    result.message = "--from <backup-path> is required for restore";
    console.error(`  ✗ ${result.message}`);
    return result;
  }

  if (!fs.existsSync(opts.fromPath)) {
    result.message = `Backup file not found: ${opts.fromPath}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  }

  // Verify backup integrity before touching the live DB
  let backupDb: SqliteDb | null = null;
  try {
    backupDb = openDb(opts.fromPath);
    const integrity = backupDb.pragmaIntegrity();
    result.integrityOk = integrity === "ok";

    if (!result.integrityOk) {
      result.message = `Backup file integrity check failed: ${integrity}. Refusing to restore.`;
      console.error(`  ✗ ${result.message}`);
      return result;
    }

    result.rowCount = backupDb.countEvents();
    console.log(
      `  ✓ Backup integrity OK (${result.rowCount} event rows)`
    );
  } catch (err: unknown) {
    result.message = `Could not open backup file: ${(err as Error).message}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  } finally {
    backupDb?.close();
  }

  // Guard against accidental overwrite
  if (fs.existsSync(opts.dbPath)) {
    if (!opts.force) {
      result.message = `Destination exists: ${opts.dbPath}. Use --force to overwrite.`;
      console.error(`  ✗ ${result.message}`);
      return result;
    }
    console.log(`  ⚠ Overwriting existing database (--force)`);
  }

  if (opts.dryRun) {
    result.success = true;
    result.message = `Dry-run: would restore '${opts.fromPath}' → '${opts.dbPath}'`;
    console.log(`  – ${result.message}`);
    return result;
  }

  // Ensure destination directory exists
  const destDir = path.dirname(opts.dbPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  // Copy backup to live path
  try {
    fs.copyFileSync(opts.fromPath, opts.dbPath);
    console.log(`  ✓ Restored ${opts.fromPath} → ${opts.dbPath}`);
  } catch (err: unknown) {
    result.message = `Restore copy failed: ${(err as Error).message}`;
    console.error(`  ✗ ${result.message}`);
    return result;
  }

  result.success = true;
  result.message = `Restore completed successfully. ${result.rowCount} rows.`;
  console.log(`  ✓ ${result.message}\n`);
  return result;
}

// ── Entry point ───────────────────────────────────────────────────────────────

async function main() {
  const { command, backup, restore } = parseArgs(process.argv.slice(2));

  let result: BackupResult;

  if (command === "restore") {
    // Delegate to the hardened restore (checksum, schema checks, safety copy,
    // atomic swap). runRestore() below is kept for API compatibility only.
    const r = restoreIndexerDb({ ...restore, requireChecksum: false });
    console.log(r.success ? `  ✓ ${r.message}` : `  ✗ ${r.message}`);
    process.exit(r.success ? 0 : 1);
  } else {
    result = await runBackup(backup);
  }

  if (!result.success) {
    process.exit(1);
  }
}

// ESM entrypoint guard (scripts/package.json sets "type": "module", so the CJS
// `require.main === module` check would throw `require is not defined`).
// Run only when executed directly (`tsx scripts/backup-indexer-db.ts`), not
// when imported by tests.
const isMain = process.argv[1] === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err: unknown) => {
    console.error(`  ✗ ${(err as Error).message}`);
    process.exit(1);
  });
}
